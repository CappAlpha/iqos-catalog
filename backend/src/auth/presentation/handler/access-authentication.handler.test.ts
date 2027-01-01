import { buildApp } from "#src/app";
import { authenticateAccess } from "#src/auth/index";
import { createAuthEnv } from "#src/config/testing/auth-env.fixture";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { SqliteUserRepository } from "#src/users/infrastructure/index";
import { randomUUID } from "node:crypto";
import { get } from "node:http";
import { expect, it } from "vitest";

it("разрешает только один Bearer и закрывает доступ при отзыве или недоступной SQLite", async () => {
    const fixture = await createTemporaryDatabase();
    let built: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
        await fixture.database.migrate.latest();
        built = await buildApp({
            ...createAuthEnv(),
            CATALOG_MODE: "local",
            LOG_LEVEL: "silent",
            SQLITE_PATH: fixture.filename,
        });
        const { app, database, sessions } = built;
        app.get("/protected-test", async (request, reply) => {
            const identity = await authenticateAccess(request, reply, sessions);
            if (identity) return { userId: identity.userId };
            return reply;
        });

        const userId = randomUUID();
        const timestamp = new Date().toISOString();
        await new SqliteUserRepository(database).create({
            id: userId,
            username: "test-user",
            usernameKey: "test-user",
            passwordHash: "fixture",
            createdAt: timestamp,
            updatedAt: timestamp,
        });
        const first = await sessions.create(userId, "web");
        const second = await sessions.create(userId, "native");
        const bearer = `Bearer ${first.accessToken}`;

        const absent = await app.inject({
            url: `/protected-test?accessToken=${first.accessToken}`,
            headers: { cookie: `accessToken=${first.accessToken}` },
        });
        const combined = await app.inject({
            url: "/protected-test",
            headers: { authorization: `${bearer}, ${bearer}` },
        });
        const valid = await app.inject({ url: "/protected-test", headers: { authorization: bearer } });
        const address = await app.listen({ host: "127.0.0.1", port: 0 });
        const duplicateStatus = await new Promise((resolve, reject) => {
            get(
                `${address}/protected-test`,
                {
                    headers: ["Host", new URL(address).host, "Authorization", bearer, "aUtHoRiZaTiOn", bearer],
                },
                (response) => {
                    response.resume();
                    resolve(response.statusCode);
                },
            ).on("error", reject);
        });

        expect(absent.statusCode).toBe(401);
        expect(absent.json()).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
        expect(combined.statusCode).toBe(401);
        expect(combined.json()).toMatchObject({ error: { code: "INVALID_ACCESS" } });
        expect(duplicateStatus).toBe(401);
        expect(valid.statusCode).toBe(200);
        expect(valid.headers["cache-control"]).toBe("no-store");
        expect(valid.json()).toEqual({ userId });

        await sessions.revoke(first.refreshToken, "web");
        const revoked = await app.inject({ url: "/protected-test", headers: { authorization: bearer } });
        expect(revoked.statusCode).toBe(401);
        expect(revoked.json()).toMatchObject({ error: { code: "SESSION_INVALID" } });
        expect(revoked.headers["www-authenticate"]).toBe("Bearer");

        await database.destroy();
        const unavailable = await app.inject({
            url: "/protected-test",
            headers: { authorization: `Bearer ${second.accessToken}` },
        });
        expect(unavailable.statusCode).toBe(503);
        expect(unavailable.json()).toMatchObject({ error: { code: "DATABASE_UNAVAILABLE" } });
        expect(unavailable.body).not.toContain(second.accessToken);
    } finally {
        await built?.app.close();
        await fixture.dispose();
    }
});
