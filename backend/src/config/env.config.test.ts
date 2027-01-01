import { registerConfig } from "#src/config/env.config";
import { createAuthEnv } from "#src/config/testing/auth-env.fixture";
import fastify from "fastify";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

async function loadConfig(env: NodeJS.ProcessEnv) {
    const app = fastify();
    try {
        return await registerConfig(app, { ...createAuthEnv(), ...env });
    } finally {
        await app.close();
    }
}

describe("Конфигурация сервера", () => {
    it("использует локальный адрес и разрешает пути от корня пакета", async () => {
        const config = await loadConfig({ CATALOG_MODE: "local" });
        const backendRoot = resolve(import.meta.dirname, "../..");

        expect(config).toMatchObject({
            host: "127.0.0.1",
            port: 3000,
            corsOrigins: [],
            auth: { accessTtlSeconds: 900, idleTtlSeconds: 604_800, absoluteTtlSeconds: 2_592_000 },
            authTransport: { webOrigins: [], sameSite: "Strict", trustLoopbackProxy: false },
            catalog: {
                source: { mode: "local" },
                feedFile: resolve(backendRoot, "assets/feed/mindbox_feed.xml"),
            },
            sqlitePath: resolve(backendRoot, "data/catalog.sqlite"),
        });
    });

    it("преобразует числовые настройки и разбирает список разрешённых origin", async () => {
        const config = await loadConfig({
            CATALOG_MODE: "remote",
            FEED_URL: "https://feed.example/catalog.xml",
            PORT: "3030",
            FEED_TIMEOUT_MS: "2000",
            CORS_ORIGINS: "https://client.example, http://localhost:5173, https://client.example",
            AUTH_WEB_ORIGINS: "https://client.example, https://client.example, https://localhost:5173",
            AUTH_WEB_COOKIE_SAME_SITE: "None",
            AUTH_TRUST_LOOPBACK_PROXY: "true",
            AUTH_ACCESS_TTL_SECONDS: "60",
            AUTH_IDLE_TTL_SECONDS: "600",
            AUTH_ABSOLUTE_TTL_SECONDS: "600",
        });

        expect(config).toMatchObject({
            port: 3030,
            corsOrigins: ["https://client.example", "http://localhost:5173"],
            authTransport: {
                webOrigins: ["https://client.example", "https://localhost:5173"],
                sameSite: "None",
                trustLoopbackProxy: true,
            },
            auth: { accessTtlSeconds: 60, idleTtlSeconds: 600, absoluteTtlSeconds: 600 },
            catalog: {
                source: { mode: "remote", feedUrl: "https://feed.example/catalog.xml" },
                timeoutMs: 2000,
            },
        });
    });

    it.each<[NodeJS.ProcessEnv, string]>([
        [{}, "CATALOG_MODE"],
        [{ CATALOG_MODE: "invalid" }, "CATALOG_MODE"],
        [{ CATALOG_MODE: "local", PORT: "65536" }, "PORT"],
        [{ CATALOG_MODE: "local", LOG_LEVEL: "verbose" }, "LOG_LEVEL"],
        [{ CATALOG_MODE: "local", FEED_MAX_BYTES: "0" }, "FEED_MAX_BYTES"],
        [{ CATALOG_MODE: "local", SQLITE_PATH: "   " }, "SQLITE_PATH"],
        [{ CATALOG_MODE: "local", CORS_ORIGINS: "*" }, "CORS_ORIGINS"],
        [{ CATALOG_MODE: "local", CORS_ORIGINS: "https://client.example/path" }, "CORS_ORIGINS"],
        [{ CATALOG_MODE: "local", AUTH_WEB_ORIGINS: "http://localhost:5173" }, "AUTH_WEB_ORIGINS"],
        [{ CATALOG_MODE: "local", AUTH_WEB_ORIGINS: "https://client.example/path" }, "AUTH_WEB_ORIGINS"],
        [{ CATALOG_MODE: "local", AUTH_WEB_ORIGINS: "*" }, "AUTH_WEB_ORIGINS"],
        [{ CATALOG_MODE: "local", AUTH_WEB_COOKIE_SAME_SITE: "Lax" }, "AUTH_WEB_COOKIE_SAME_SITE"],
        [{ CATALOG_MODE: "local", HOST: "0.0.0.0", AUTH_TRUST_LOOPBACK_PROXY: "true" }, "AUTH_TRUST_LOOPBACK_PROXY"],
        [{ CATALOG_MODE: "remote" }, "FEED_URL"],
        [{ CATALOG_MODE: "remote", FEED_URL: "file:///catalog.xml" }, "FEED_URL"],
        [{ CATALOG_MODE: "remote", FEED_URL: "https://user:password@feed.example" }, "FEED_URL"],
    ])("отклоняет настройки %j до открытия порта (%s)", async (env, name) => {
        await expect(loadConfig(env)).rejects.toThrow(name);
    });

    it.each<[NodeJS.ProcessEnv, string]>([
        [{ AUTH_ISSUER: undefined }, "AUTH_ISSUER"],
        [{ AUTH_AUDIENCE: "   " }, "AUTH_AUDIENCE"],
        [{ AUTH_ACTIVE_KID: "unknown" }, "AUTH_ACTIVE_KID"],
        [{ AUTH_SIGNING_KEYS: undefined }, "AUTH_SIGNING_KEYS"],
        [{ AUTH_ACCESS_TTL_SECONDS: "1.5" }, "AUTH_ACCESS_TTL_SECONDS"],
        [{ AUTH_IDLE_TTL_SECONDS: "900" }, "AUTH_ACCESS_TTL_SECONDS"],
        [{ AUTH_IDLE_TTL_SECONDS: "2592001" }, "AUTH_IDLE_TTL_SECONDS"],
        [{ AUTH_ABSOLUTE_TTL_SECONDS: "9007199254740991" }, "AUTH_ABSOLUTE_TTL_SECONDS"],
        [{ AUTH_ABSOLUTE_TTL_SECONDS: "0" }, "AUTH_ABSOLUTE_TTL_SECONDS"],
    ])("отклоняет ошибочную настройку авторизации %j (%s)", async (env, name) => {
        await expect(loadConfig({ CATALOG_MODE: "local", ...env })).rejects.toThrow(name);
    });

    it("отклоняет короткие, неканонические и повторяющиеся ключи без вывода значения", async () => {
        const key = randomBytes(32).toString("base64url");
        const anotherKey = randomBytes(32).toString("base64url");
        const testCases = [
            "invalid JSON",
            "[]",
            JSON.stringify([{ kid: "test-key", key: "short" }]),
            JSON.stringify([{ kid: "test-key", key: key + "=" }]),
            JSON.stringify([
                { kid: "test-key", key },
                { kid: "test-key", key: anotherKey },
            ]),
            JSON.stringify([
                { kid: "test-key", key },
                { kid: "other", key },
            ]),
        ];

        for (const value of testCases) {
            const result = loadConfig({ CATALOG_MODE: "local", AUTH_SIGNING_KEYS: value });
            await expect(result).rejects.toThrow("AUTH_SIGNING_KEYS");
            await expect(result).rejects.not.toThrow(key);
        }
    });
});
