import type {
    IRefreshGeneration,
    ISessionRepository,
    ISessionTransaction,
    IStoredRefresh,
} from "#src/auth/application/interface/session-repository.interface";
import type { IAccessTokenCodec, IRefreshTokenCodec } from "#src/auth/application/interface/session-tokens.interface";
import { isSessionActive } from "#src/auth/domain/type/session.type";
import type { IAccessIdentity, ISession, TSessionChannel } from "#src/auth/domain/type/session.type";

const SECOND_MS = 1_000;

interface ISessionLifetimes {
    readonly accessTtlSeconds: number;
    readonly idleTtlSeconds: number;
    readonly absoluteTtlSeconds: number;
}

interface ISessionDependencies {
    readonly repository: ISessionRepository;
    readonly access: IAccessTokenCodec;
    readonly refresh: IRefreshTokenCodec;
    readonly lifetimes: ISessionLifetimes;
    readonly now: () => number;
    readonly newId: () => string;
}

interface ITokenPair extends IAccessIdentity {
    readonly accessToken: string;
    readonly accessExpiresAt: number;
    readonly refreshToken: string;
    readonly refreshExpiresAt: number;
}

type TRefreshResult =
    | { readonly status: "issued"; readonly pair: ITokenPair; readonly user: IStoredRefresh["user"] }
    | { readonly status: "invalid-session" };

type TAccessResult =
    | { readonly status: "authorized"; readonly identity: IAccessIdentity }
    | { readonly status: "access-expired" | "invalid-access" | "invalid-session" | "database-unavailable" };

export class SessionService {
    private readonly dependencies: ISessionDependencies;

    public constructor(dependencies: ISessionDependencies) {
        this.dependencies = dependencies;
    }

    public create(userId: string, channel: TSessionChannel): Promise<ITokenPair> {
        return this.dependencies.repository.write((transaction) =>
            this.createInTransaction(transaction, userId, channel),
        );
    }

    public async createInTransaction(
        transaction: Pick<ISessionTransaction, "create">,
        userId: string,
        channel: TSessionChannel,
    ): Promise<ITokenPair> {
        const { now, newId, lifetimes } = this.dependencies;
        const createdAt = now();
        const absoluteExpiresAt = createdAt + lifetimes.absoluteTtlSeconds * SECOND_MS;
        const session: ISession = {
            sessionId: newId(),
            userId,
            channel,
            createdAt,
            lastRefreshedAt: createdAt,
            idleExpiresAt: this.idleExpiry(createdAt, absoluteExpiresAt),
            absoluteExpiresAt,
            revokedAt: null,
        };
        const issued = await this.issue(session, createdAt);
        if (!issued) throw new Error("A new session must have time to issue an access token");

        await transaction.create(session, issued.generation);
        return issued.pair;
    }

    public async validateAccess(
        token: string,
        sessionLookup: Pick<ISessionRepository, "findSession"> = this.dependencies.repository,
    ): Promise<TAccessResult> {
        const { access, now } = this.dependencies;
        const verified = await access.verify(token, now());
        if (verified.status !== "valid") return { status: verified.status };

        let session: ISession | null;
        try {
            session = await sessionLookup.findSession(verified.identity);
        } catch {
            return { status: "database-unavailable" };
        }

        const checkedAt = now();
        if (!session || !isSessionActive(session, checkedAt)) return { status: "invalid-session" };
        if (Math.floor(checkedAt / SECOND_MS) >= verified.expiresAt) return { status: "access-expired" };
        return { status: "authorized", identity: verified.identity };
    }

    public async refresh(token: string, channel: TSessionChannel): Promise<TRefreshResult> {
        const { repository, refresh, now } = this.dependencies;
        const hash = refresh.hash(token);
        if (!hash) return { status: "invalid-session" };

        const rotate = () =>
            repository.write<TRefreshResult | "retry">(async (transaction) => {
                const current = await transaction.findRefresh(hash);
                const refreshedAt = now();
                if (!current || current.session.channel !== channel || !isSessionActive(current.session, refreshedAt)) {
                    return { status: "invalid-session" };
                }

                const { session, usedAt, expiresAt } = current;
                if (usedAt !== null) {
                    await transaction.revoke(session.sessionId, refreshedAt, "refresh-reuse");
                    return { status: "invalid-session" };
                }
                if (refreshedAt >= expiresAt || refreshedAt < session.lastRefreshedAt) {
                    return { status: "invalid-session" };
                }

                const updated = {
                    ...session,
                    lastRefreshedAt: refreshedAt,
                    idleExpiresAt: this.idleExpiry(refreshedAt, session.absoluteExpiresAt),
                };
                const issued = await this.issue(updated, refreshedAt);
                if (!issued) return { status: "invalid-session" };
                if (!(await transaction.rotate(updated, hash, issued.generation))) return "retry";
                return { status: "issued", pair: issued.pair, user: current.user };
            });

        const first = await rotate();
        if (first !== "retry") return first;

        const second = await rotate();
        if (second === "retry") throw new Error("Unable to consume the refresh token");
        return second;
    }

    public async revoke(token: string, channel: TSessionChannel): Promise<void> {
        const { refresh, repository, now } = this.dependencies;
        const hash = refresh.hash(token);
        if (!hash) return;

        await repository.write(async (transaction) => {
            const current = await transaction.findRefresh(hash);
            if (current?.session.channel === channel) {
                await transaction.revoke(current.session.sessionId, now(), "logout");
            }
        });
    }

    public async revokeAll(identity: IAccessIdentity): Promise<boolean> {
        const { repository, now } = this.dependencies;
        return repository.write(async (transaction) => {
            const session = await transaction.findSession(identity);
            const revokedAt = now();
            if (!session || !isSessionActive(session, revokedAt)) return false;

            await transaction.revokeAll(session.userId, revokedAt, "logout-all");
            return true;
        });
    }

    private idleExpiry(now: number, absoluteExpiresAt: number): number {
        return Math.min(now + this.dependencies.lifetimes.idleTtlSeconds * SECOND_MS, absoluteExpiresAt);
    }

    private async issue(
        session: ISession,
        now: number,
    ): Promise<{ pair: ITokenPair; generation: IRefreshGeneration } | null> {
        const { access, refresh, newId, lifetimes } = this.dependencies;
        const accessExpiry = Math.min(
            now + lifetimes.accessTtlSeconds * SECOND_MS,
            session.idleExpiresAt,
            session.absoluteExpiresAt,
        );
        const issuedAt = Math.floor(now / SECOND_MS);
        const expiresAt = Math.floor(accessExpiry / SECOND_MS);
        if (accessExpiry - now < SECOND_MS) return null;

        const { sessionId, userId } = session;
        const accessToken = await access.sign({ sessionId, userId, issuedAt, expiresAt });
        if (Math.floor(this.dependencies.now() / SECOND_MS) >= expiresAt) return null;

        const refreshToken = refresh.generate();
        const hash = refresh.hash(refreshToken);
        if (!hash) throw new Error("Generated refresh token has an invalid format");

        return {
            pair: {
                sessionId,
                userId,
                accessToken,
                accessExpiresAt: expiresAt,
                refreshToken,
                refreshExpiresAt: session.idleExpiresAt,
            },
            generation: { id: newId(), hash, issuedAt: now, expiresAt: session.idleExpiresAt },
        };
    }
}
