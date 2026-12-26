import type {
    IRefreshGeneration,
    IRegistrationRepository,
    ISessionRepository,
    ISessionTransaction,
} from "#src/auth/application/interface/session-repository.interface";
import type {
    IAccessIdentity,
    ISession,
    TSessionChannel,
    TSessionRevokeReason,
} from "#src/auth/domain/type/session.type";
import { getSqliteError } from "#src/shared/database/index";
import type { IUserRegistrationRepository } from "#src/users/index";
import { SqliteUserRepository } from "#src/users/infrastructure/index";
import type { Knex } from "knex";
import { setTimeout as pause } from "node:timers/promises";

interface ISessionRow {
    id: string;
    user_id: string;
    channel: TSessionChannel;
    created_at: string;
    last_refreshed_at: string;
    idle_expires_at: string;
    absolute_expires_at: string;
    revoked_at: string | null;
    revoke_reason: TSessionRevokeReason | null;
}

interface IRefreshRow {
    id: string;
    session_id: string;
    token_hash: string;
    issued_at: string;
    expires_at: string;
    used_at: string | null;
}

const WRITE_ATTEMPTS = 3;
const WRITE_RETRY_DELAY_MS = 25;

function iso(time: number): string {
    return new Date(time).toISOString();
}

function toSession(row: ISessionRow): ISession {
    return {
        sessionId: row.id,
        userId: row.user_id,
        channel: row.channel,
        createdAt: Date.parse(row.created_at),
        lastRefreshedAt: Date.parse(row.last_refreshed_at),
        idleExpiresAt: Date.parse(row.idle_expires_at),
        absoluteExpiresAt: Date.parse(row.absolute_expires_at),
        revokedAt: row.revoked_at === null ? null : Date.parse(row.revoked_at),
    };
}

function selectSessions(database: Knex) {
    return database<ISessionRow>("sessions").join("users", "users.id", "sessions.user_id").select("sessions.*");
}

async function findSession(database: Knex, identity: IAccessIdentity): Promise<ISession | null> {
    const row = await selectSessions(database)
        .where({ "sessions.id": identity.sessionId, "sessions.user_id": identity.userId })
        .first<ISessionRow>();
    return row ? toSession(row) : null;
}

async function insertGeneration(database: Knex.Transaction, sessionId: string, generation: IRefreshGeneration) {
    await database<IRefreshRow>("refresh_tokens").insert({
        id: generation.id,
        session_id: sessionId,
        token_hash: generation.hash,
        issued_at: iso(generation.issuedAt),
        expires_at: iso(generation.expiresAt),
        used_at: null,
    });
}

class SqliteSessionTransaction implements ISessionTransaction {
    private readonly database: Knex.Transaction;

    public constructor(database: Knex.Transaction) {
        this.database = database;
    }

    public findSession(identity: IAccessIdentity) {
        return findSession(this.database, identity);
    }

    public async findRefresh(hash: string) {
        const row = await selectSessions(this.database)
            .join("refresh_tokens", "refresh_tokens.session_id", "sessions.id")
            .where("refresh_tokens.token_hash", hash)
            .first<ISessionRow & Pick<IRefreshRow, "used_at" | "expires_at"> & { username: string }>(
                "refresh_tokens.used_at",
                "refresh_tokens.expires_at",
                "users.username",
            );
        if (!row) return null;

        return {
            session: toSession(row),
            user: { id: row.user_id, username: row.username },
            usedAt: row.used_at === null ? null : Date.parse(row.used_at),
            expiresAt: Date.parse(row.expires_at),
        };
    }

    public async create(session: ISession, refresh: IRefreshGeneration): Promise<void> {
        await this.database<ISessionRow>("sessions").insert({
            id: session.sessionId,
            user_id: session.userId,
            channel: session.channel,
            created_at: iso(session.createdAt),
            last_refreshed_at: iso(session.lastRefreshedAt),
            idle_expires_at: iso(session.idleExpiresAt),
            absolute_expires_at: iso(session.absoluteExpiresAt),
        });
        await insertGeneration(this.database, session.sessionId, refresh);
    }

    public async rotate(session: ISession, usedHash: string, refresh: IRefreshGeneration): Promise<boolean> {
        const changed = await this.database<IRefreshRow>("refresh_tokens")
            .where({ token_hash: usedHash, session_id: session.sessionId })
            .whereNull("used_at")
            .update({ used_at: iso(refresh.issuedAt) });
        if (changed !== 1) return false;

        await this.database<ISessionRow>("sessions")
            .where({ id: session.sessionId })
            .update({
                last_refreshed_at: iso(session.lastRefreshedAt),
                idle_expires_at: iso(session.idleExpiresAt),
            });
        await insertGeneration(this.database, session.sessionId, refresh);
        return true;
    }

    public async revoke(sessionId: string, now: number, reason: TSessionRevokeReason): Promise<void> {
        await this.database<ISessionRow>("sessions")
            .where({ id: sessionId })
            .whereNull("revoked_at")
            .update({ revoked_at: iso(now), revoke_reason: reason });
    }

    public async revokeAll(userId: string, now: number): Promise<void> {
        await this.database<ISessionRow>("sessions")
            .where({ user_id: userId })
            .whereNull("revoked_at")
            .update({ revoked_at: iso(now), revoke_reason: "logout-all" });
    }
}

export class SqliteSessionRepository implements ISessionRepository, IRegistrationRepository {
    private readonly database: Knex;

    public constructor(database: Knex) {
        this.database = database;
    }

    public findSession(identity: IAccessIdentity) {
        return findSession(this.database, identity);
    }

    public write<T>(operation: (transaction: ISessionTransaction) => Promise<T>): Promise<T> {
        return this.writeTransaction((transaction) => operation(new SqliteSessionTransaction(transaction)));
    }

    public writeRegistration<T>(
        operation: (users: IUserRegistrationRepository, sessions: Pick<ISessionTransaction, "create">) => Promise<T>,
    ): Promise<T> {
        return this.writeTransaction((transaction) =>
            operation(new SqliteUserRepository(transaction), new SqliteSessionTransaction(transaction)),
        );
    }

    private async writeTransaction<T>(operation: (transaction: Knex.Transaction) => Promise<T>): Promise<T> {
        for (let attempt = 1; ; attempt++) {
            let hasWriteLock = false;
            try {
                return await this.database.transaction(async (transaction) => {
                    // SQLite must acquire the writer lock before the first read, even across server processes.
                    await transaction.raw("UPDATE sessions SET id = id WHERE 0");
                    hasWriteLock = true;
                    return operation(transaction);
                });
            } catch (error) {
                const code = getSqliteError(error)?.code;
                const isBusy = code === "SQLITE_BUSY" || code?.startsWith("SQLITE_BUSY_");
                if (hasWriteLock || !isBusy || attempt >= WRITE_ATTEMPTS) throw error;
            }

            await pause(WRITE_RETRY_DELAY_MS);
        }
    }

    public async deleteFinished(before: number, limit: number): Promise<number> {
        const completedAt = this.database.raw("coalesce(revoked_at, idle_expires_at)");
        const finished = this.database<ISessionRow>("sessions")
            .select("id")
            .where(completedAt, "<=", iso(before))
            .orderBy([
                { column: completedAt, order: "asc" },
                { column: "id", order: "asc" },
            ])
            .limit(limit);

        return this.database<ISessionRow>("sessions").whereIn("id", finished).delete();
    }
}
