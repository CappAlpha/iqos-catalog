import { AccessJwtAdapter, refreshTokenCodec, SessionService, SqliteSessionRepository } from "#src/auth/index";
import { createDatabase } from "#src/shared/database/index";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { SqliteUserRepository } from "#src/users/infrastructure/index";
import type { Knex } from "knex";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const DAY = 24 * 60 * 60 * 1_000;
const START = Date.UTC(2026, 11, 16, 10);
const AccountId = randomUUID();
const OtherId = randomUUID();
const Lifetimes = { accessTtlSeconds: 900, idleTtlSeconds: 604_800, absoluteTtlSeconds: 2_592_000 };
const JwtConfig = {
    ...Lifetimes,
    issuer: "catalog-test",
    audience: "catalog-test-api",
    activeKid: "current",
    signingKeys: new Map([["current", randomBytes(32)]]),
};

function hash(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

describe("Серверные сессии в SQLite", () => {
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;
    let store: SqliteSessionRepository;
    let sessions: SessionService;
    let database: Knex;
    let now: number;

    function connect(connection: Knex): SessionService {
        return new SessionService({
            repository: new SqliteSessionRepository(connection),
            access: new AccessJwtAdapter(JwtConfig),
            refresh: refreshTokenCodec,
            lifetimes: Lifetimes,
            newId: randomUUID,
            now: () => now,
        });
    }

    beforeEach(async () => {
        fixture = await createTemporaryDatabase();
        database = fixture.database;
        await database.migrate.latest();
        await database.raw("PRAGMA journal_mode = WAL");
        now = START;
        const users = new SqliteUserRepository(database);
        const timestamp = new Date(now).toISOString();
        for (const [id, username] of [
            [AccountId, "catalog-test"],
            [OtherId, "catalog-other"],
        ] as const) {
            await users.create({
                id,
                username,
                usernameKey: username,
                createdAt: timestamp,
                updatedAt: timestamp,
                passwordHash: "fixture",
            });
        }

        store = new SqliteSessionRepository(database);
        sessions = connect(database);
    });

    afterEach(async () => {
        await fixture.dispose();
    });

    it("создаёт независимые сессии и хранит SHA-256 от refresh-токена", async () => {
        const first = await sessions.create(AccountId, "web");
        const other = await sessions.create(AccountId, "native");
        const stored = await database("refresh_tokens").where({ session_id: first.sessionId }).first<{
            token_hash: string;
            expires_at: string;
        }>();

        expect(first.sessionId).not.toBe(other.sessionId);
        expect(first.refreshToken).not.toBe(other.refreshToken);
        expect(Buffer.from(first.refreshToken, "base64url")).toHaveLength(32);
        expect(first.accessExpiresAt).toBe(START / 1_000 + 900);
        expect(first.refreshExpiresAt).toBe(START + 7 * DAY);
        expect(stored?.token_hash).toBe(hash(first.refreshToken));
        expect(stored?.expires_at).toBe(new Date(first.refreshExpiresAt).toISOString());
        await expect(sessions.validateAccess(first.accessToken)).resolves.toEqual({
            status: "authorized",
            identity: { userId: AccountId, sessionId: first.sessionId },
        });
    });

    it("проверяет владельца сессии, существование сессии и срок JWT", async () => {
        const first = await sessions.create(AccountId, "web");
        const jwt = new AccessJwtAdapter(JwtConfig);
        const dates = { issuedAt: START / 1_000, expiresAt: first.accessExpiresAt };
        const wrongOwner = await jwt.sign({ ...dates, userId: OtherId, sessionId: first.sessionId });
        const missingSession = await jwt.sign({ ...dates, userId: AccountId, sessionId: randomUUID() });

        await expect(sessions.validateAccess(wrongOwner)).resolves.toEqual({ status: "invalid-session" });
        await expect(sessions.validateAccess(missingSession)).resolves.toEqual({ status: "invalid-session" });
        now = first.accessExpiresAt * 1_000 - 1;
        await expect(sessions.validateAccess(first.accessToken)).resolves.toMatchObject({ status: "authorized" });
        now += 1;
        await expect(sessions.validateAccess(first.accessToken)).resolves.toEqual({ status: "access-expired" });
    });

    it("меняет поколение в той же сессии и сохраняет действующий прежний access JWT", async () => {
        const first = await sessions.create(AccountId, "web");
        now += 60_000;

        const result = await sessions.refresh(first.refreshToken, "web");
        const rows = await database("refresh_tokens")
            .where({ session_id: first.sessionId })
            .orderBy("issued_at")
            .select<{ token_hash: string; used_at: string | null }[]>("token_hash", "used_at");

        expect(result).toMatchObject({
            status: "issued",
            pair: { userId: AccountId, sessionId: first.sessionId, refreshExpiresAt: now + 7 * DAY },
        });
        if (result.status !== "issued") throw new Error("Expected token rotation");
        expect(rows).toEqual([
            { token_hash: hash(first.refreshToken), used_at: new Date(now).toISOString() },
            { token_hash: hash(result.pair.refreshToken), used_at: null },
        ]);
        await expect(sessions.validateAccess(first.accessToken)).resolves.toMatchObject({ status: "authorized" });
    });

    it("отказывает неизвестному токену и другому каналу без изменений цепочки", async () => {
        const first = await sessions.create(AccountId, "web");

        await expect(sessions.refresh(refreshTokenCodec.generate(), "web")).resolves.toEqual({
            status: "invalid-session",
        });
        await expect(sessions.refresh(first.refreshToken, "native")).resolves.toEqual({ status: "invalid-session" });
        await sessions.revoke(first.refreshToken, "native");

        await expect(sessions.refresh(first.refreshToken, "web")).resolves.toMatchObject({ status: "issued" });
    });

    it.each([
        [-1, "issued"],
        [0, "invalid-session"],
        [1, "invalid-session"],
    ])("проверяет срок бездействия на смещении %i мс от границы", async (offset, status) => {
        const pair = await sessions.create(AccountId, "web");
        now = pair.refreshExpiresAt + offset;

        await expect(sessions.refresh(pair.refreshToken, "web")).resolves.toMatchObject({ status });
    });

    it("округляет сроки вниз в конце 30-го дня и отказывает при нулевом остатке", async () => {
        const first = await sessions.create(AccountId, "web");
        let pair = first;
        for (const day of [6, 12, 18, 24, 29]) {
            now = START + day * DAY;
            const result = await sessions.refresh(pair.refreshToken, "web");
            if (result.status !== "issued") throw new Error("Expected an active session");
            pair = result.pair;
        }
        const absolute = START + 30 * DAY;
        now = absolute - 1_500;

        const last = await sessions.refresh(pair.refreshToken, "web");

        expect(last).toMatchObject({
            status: "issued",
            pair: { sessionId: first.sessionId, refreshExpiresAt: absolute, accessExpiresAt: absolute / 1_000 },
        });
        if (last.status !== "issued") throw new Error("Expected final token pair");
        now = absolute - 1;
        await expect(sessions.validateAccess(last.pair.accessToken)).resolves.toMatchObject({ status: "authorized" });
        const tooLate = await sessions.refresh(last.pair.refreshToken, "web");
        expect(tooLate.status).toBe("invalid-session");
        await expect(
            database("refresh_tokens")
                .where({ token_hash: hash(last.pair.refreshToken) })
                .pluck("used_at"),
        ).resolves.toEqual([null]);
        now += 1;
        await expect(sessions.validateAccess(last.pair.accessToken)).resolves.toEqual({ status: "access-expired" });
        await expect(sessions.refresh(last.pair.refreshToken, "web")).resolves.toEqual({ status: "invalid-session" });
        now += 1;
        await expect(sessions.refresh(last.pair.refreshToken, "web")).resolves.toEqual({ status: "invalid-session" });
    });

    it("обнаруживает повтор после срока старого поколения и отзывает только затронутую сессию", async () => {
        const first = await sessions.create(AccountId, "web");
        const other = await sessions.create(AccountId, "native");
        now += 6 * DAY;
        const rotated = await sessions.refresh(first.refreshToken, "web");
        const otherRotated = await sessions.refresh(other.refreshToken, "native");
        if (rotated.status !== "issued" || otherRotated.status !== "issued") throw new Error("Expected rotation");
        now += DAY + 1;
        const latest = await sessions.refresh(rotated.pair.refreshToken, "web");
        const latestOther = await sessions.refresh(otherRotated.pair.refreshToken, "native");
        if (latest.status !== "issued" || latestOther.status !== "issued") throw new Error("Expected rotation");

        await expect(sessions.refresh(first.refreshToken, "web")).resolves.toEqual({ status: "invalid-session" });

        await expect(sessions.validateAccess(latest.pair.accessToken)).resolves.toEqual({ status: "invalid-session" });
        await expect(sessions.refresh(latest.pair.refreshToken, "web")).resolves.toEqual({ status: "invalid-session" });
        await expect(sessions.validateAccess(latestOther.pair.accessToken)).resolves.toMatchObject({
            status: "authorized",
        });
    });

    it("отзывает один вход по старому поколению и все остальные входы только того же владельца", async () => {
        const first = await sessions.create(AccountId, "web");
        const other = await sessions.create(AccountId, "native");
        const anotherWeb = await sessions.create(AccountId, "web");
        const anotherUser = await sessions.create(OtherId, "web");
        const rotated = await sessions.refresh(first.refreshToken, "web");
        if (rotated.status !== "issued") throw new Error("Expected rotation");

        await sessions.revoke(first.refreshToken, "web");
        await sessions.revoke(first.refreshToken, "web");
        await expect(sessions.validateAccess(rotated.pair.accessToken)).resolves.toEqual({ status: "invalid-session" });
        await expect(sessions.validateAccess(anotherWeb.accessToken)).resolves.toMatchObject({ status: "authorized" });
        await expect(sessions.revokeAll({ userId: OtherId, sessionId: other.sessionId })).resolves.toBe(false);
        await expect(sessions.revokeAll({ userId: AccountId, sessionId: other.sessionId })).resolves.toBe(true);

        await expect(sessions.validateAccess(other.accessToken)).resolves.toEqual({ status: "invalid-session" });
        await expect(sessions.refresh(anotherWeb.refreshToken, "web")).resolves.toEqual({ status: "invalid-session" });
        await expect(sessions.validateAccess(anotherUser.accessToken)).resolves.toMatchObject({ status: "authorized" });
    });

    it("сериализует одновременный refresh из двух пулов и отзывает результат гонки", async () => {
        const first = await sessions.create(AccountId, "web");
        const secondConnection = createDatabase(fixture.filename);
        const secondServer = connect(secondConnection);
        try {
            const results = await Promise.all([
                sessions.refresh(first.refreshToken, "web"),
                secondServer.refresh(first.refreshToken, "web"),
            ]);

            expect(results.map(({ status }) => status).sort()).toEqual(["invalid-session", "issued"]);
            const issued = results.find((result) => result.status === "issued");
            if (!issued) throw new Error("Expected exactly one issuance");
            await expect(secondServer.validateAccess(issued.pair.accessToken)).resolves.toEqual({
                status: "invalid-session",
            });
            await expect(sessions.refresh(issued.pair.refreshToken, "web")).resolves.toEqual({
                status: "invalid-session",
            });
        } finally {
            await secondConnection.destroy();
        }
    });

    it("сериализует refresh с выходом из той же сессии", async () => {
        const first = await sessions.create(AccountId, "web");
        const secondConnection = createDatabase(fixture.filename);
        try {
            const [result] = await Promise.all([
                sessions.refresh(first.refreshToken, "web"),
                connect(secondConnection).revoke(first.refreshToken, "web"),
            ]);

            await expect(sessions.validateAccess(first.accessToken)).resolves.toEqual({ status: "invalid-session" });
            if (result.status === "issued") {
                await expect(sessions.refresh(result.pair.refreshToken, "web")).resolves.toEqual({
                    status: "invalid-session",
                });
                await expect(sessions.validateAccess(result.pair.accessToken)).resolves.toEqual({
                    status: "invalid-session",
                });
            }
        } finally {
            await secondConnection.destroy();
        }
    });

    it("откатывает выпуск цепочки и расход текущего поколения при сбое вставки", async () => {
        const first = await sessions.create(AccountId, "web");
        const initial = await store.findSession(first);
        now += 60_000;
        await database.raw(`CREATE TRIGGER reject_refresh BEFORE INSERT ON refresh_tokens
            BEGIN SELECT RAISE(ABORT, 'fixture insert failure'); END`);

        await expect(sessions.refresh(first.refreshToken, "web")).rejects.toThrow("fixture insert failure");
        await expect(sessions.create(OtherId, "native")).rejects.toThrow("fixture insert failure");

        await expect(store.findSession(first)).resolves.toEqual(initial);
        await expect(
            database("refresh_tokens").where({ session_id: first.sessionId }).pluck("used_at"),
        ).resolves.toEqual([null]);
        await expect(database("sessions").where({ user_id: OtherId }).select("id")).resolves.toEqual([]);
        await database.raw("DROP TRIGGER reject_refresh");
        await expect(sessions.refresh(first.refreshToken, "web")).resolves.toMatchObject({ status: "issued" });
    });

    it("сохраняет вход и зафиксированный отзыв при повторном открытии файла", async () => {
        const first = await sessions.create(AccountId, "web");
        const revoked = await sessions.create(AccountId, "native");
        const rotated = await sessions.refresh(revoked.refreshToken, "native");
        if (rotated.status !== "issued") throw new Error("Expected rotation");
        await sessions.refresh(revoked.refreshToken, "native");
        await database.destroy();
        const reopened = createDatabase(fixture.filename);

        try {
            const restarted = connect(reopened);

            await expect(restarted.validateAccess(first.accessToken)).resolves.toMatchObject({ status: "authorized" });
            await expect(restarted.validateAccess(rotated.pair.accessToken)).resolves.toEqual({
                status: "invalid-session",
            });
            await expect(restarted.refresh(rotated.pair.refreshToken, "native")).resolves.toEqual({
                status: "invalid-session",
            });
        } finally {
            await reopened.destroy();
        }
    });

    it("удаляет только завершённые цепочки ограниченной порцией и сохраняет владельцев и заказ", async () => {
        const first = await sessions.create(AccountId, "web");
        await sessions.revoke(first.refreshToken, "web");
        const expired = await sessions.create(AccountId, "native");
        now += 14 * DAY;
        const active = await sessions.create(AccountId, "web");
        await database("orders").insert({
            id: randomUUID(),
            user_id: AccountId,
            request_id: "request",
            request_hash: "hash",
            catalog_version: "version",
            currency_id: "RUB",
            total_price_minor: 0,
            created_at: new Date(now).toISOString(),
        });

        await expect(store.deleteFinished(now - 7 * DAY, 1)).resolves.toBe(1);
        await expect(database("refresh_tokens").where({ session_id: first.sessionId }).pluck("id")).resolves.toEqual(
            [],
        );
        await expect(store.findSession(expired)).resolves.not.toBeNull();
        await expect(store.deleteFinished(now - 7 * DAY, 1)).resolves.toBe(1);
        await expect(store.findSession(expired)).resolves.toBeNull();
        await expect(sessions.validateAccess(active.accessToken)).resolves.toMatchObject({ status: "authorized" });
        await expect(database("users").pluck("id")).resolves.toHaveLength(2);
        await expect(database("orders").pluck("user_id")).resolves.toEqual([AccountId]);
    });
});
