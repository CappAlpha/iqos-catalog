import { buildApp } from "#src/app";
import { createAuthEnv } from "#src/config/testing/auth-env.fixture";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

describe("HTTP API", () => {
    let app: FastifyInstance;
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;

    beforeAll(async () => {
        fixture = await createTemporaryDatabase();
        await fixture.database.migrate.latest();
    });

    afterAll(async () => {
        await fixture?.dispose();
    });

    beforeEach(async () => {
        ({ app } = await buildApp({
            ...createAuthEnv(),
            NODE_ENV: "test",
            LOG_LEVEL: "silent",
            CATALOG_MODE: "local",
            CORS_ORIGINS: "https://client.example",
            SQLITE_PATH: fixture.filename,
        }));
        app.register((server, _options, done) => {
            server.post("/validation-test", {
                schema: {
                    body: {
                        type: "object",
                        additionalProperties: false,
                        required: ["quantity"],
                        properties: { quantity: { type: "integer" } },
                    },
                },
                handler: () => ({ status: "ok" }),
            });
            server.get("/error-test", () => {
                throw new Error("Internal detail that must stay private");
            });
            done();
        });
    });

    afterEach(async () => {
        await app?.close();
    });

    it("проверяет живой процесс без открытия порта", async () => {
        const response = await app.inject({ method: "GET", url: "/api/health" });

        expect(app.server.listening).toBe(false);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ status: "ok" });
    });

    it("отклоняет лишний query-параметр и назначает собственный traceId", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/health?extra=private",
            headers: { "request-id": "external-id" },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
            error: {
                code: "VALIDATION_ERROR",
                message: "The request contains invalid data",
            },
        });
        expect(response.json()).toHaveProperty("error.traceId", expect.stringMatching(/^[\da-f-]{36}$/u));
    });

    it.each([{ quantity: "2" }, { quantity: 2, price: 99 }])("отклоняет строго невалидное тело %j", async (payload) => {
        const response = await app.inject({ method: "POST", url: "/validation-test", payload });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    });

    it("возвращает 413 при превышении лимита размера тела", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/validation-test",
            payload: { quantity: 2, oversized: "x".repeat(128 * 1024) },
        });

        expect(response.statusCode).toBe(413);
        expect(response.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
    });

    it.each([
        ["/api/unknown", 404, "NOT_FOUND"],
        ["/error-test", 500, "INTERNAL_ERROR"],
    ])("возвращает безопасную ошибку для %s", async (url, status, code) => {
        const response = await app.inject({ method: "GET", url });

        expect(response.statusCode).toBe(status);
        expect(response.json()).toMatchObject({ error: { code } });
        expect(response.json()).toHaveProperty("error.traceId", expect.any(String));
        expect(response.body).not.toContain("Internal detail");
    });

    it("ограничивает частоту запросов и сообщает, когда можно повторить", async () => {
        for (let count = 0; count < 120; count++) {
            const response = await app.inject({ method: "GET", url: "/api/health" });
            expect(response.statusCode).toBe(200);
        }

        const response = await app.inject({ method: "GET", url: "/api/health" });

        expect(response.statusCode).toBe(429);
        expect(response.headers["retry-after"]).toBeDefined();
        expect(response.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
    });

    it("разрешает CORS только для настроенного origin", async () => {
        const response = await app.inject({
            method: "OPTIONS",
            url: "/api/health",
            headers: {
                origin: "https://client.example",
                "access-control-request-method": "POST",
                "access-control-request-headers": "content-type",
            },
        });
        const unrelated = await app.inject({
            method: "GET",
            url: "/api/health",
            headers: { origin: "https://other.example" },
        });

        expect(response.statusCode).toBe(204);
        expect(response.headers["access-control-allow-origin"]).toBe("https://client.example");
        expect(response.headers["access-control-allow-methods"]).toContain("POST");
        expect(response.headers["access-control-allow-headers"]).toBe("Content-Type, Authorization");
        expect(response.headers["access-control-allow-credentials"]).toBeUndefined();
        expect(unrelated.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("возвращает общую JSON-ошибку при некорректном CORS preflight", async () => {
        const response = await app.inject({ method: "OPTIONS", url: "/api/health" });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    });
});

describe("Жизненный цикл SQLite при запуске API", () => {
    it("требует явную миграцию и закрывает пул при отказе запуска и при остановке", async () => {
        const fixture = await createTemporaryDatabase();
        const env = { ...createAuthEnv(), CATALOG_MODE: "local", LOG_LEVEL: "silent", SQLITE_PATH: fixture.filename };

        try {
            await expect(buildApp(env)).rejects.toThrow(/db:migrate/u);
            await fixture.database.migrate.up({ name: "001-create-orders" });
            await expect(buildApp(env)).rejects.toThrow(/schema version/u);
            expect(await fixture.database("knex_migrations").pluck("name")).toEqual(["001-create-orders"]);

            await fixture.database.migrate.latest();
            const { app, database, users } = await buildApp(env);
            try {
                expect((await app.inject("/api/health")).statusCode).toBe(200);
                const auth = await app.inject({ url: "/api/auth/me", headers: { "x-forwarded-proto": "https" } });
                expect(auth.statusCode).toBe(403);
                expect(auth.json()).toMatchObject({ error: { code: "HTTPS_REQUIRED" } });
                expect(await users.findById("unknown")).toBeNull();
            } finally {
                await app.close();
            }

            await expect(database.raw("SELECT 1")).rejects.toThrow(/Unable to acquire a connection/u);
        } finally {
            await fixture.dispose();
        }
    });
});
