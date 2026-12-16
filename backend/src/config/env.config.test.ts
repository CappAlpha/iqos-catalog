import { buildApp } from "#src/app";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Конфигурация сервера", () => {
    it("использует локальный адрес и разрешает пути от корня пакета", async () => {
        const { app, config } = await buildApp({ CATALOG_MODE: "local" });
        const backendRoot = resolve(import.meta.dirname, "../..");
        await app.close();

        expect(config).toMatchObject({
            host: "127.0.0.1",
            port: 3000,
            corsOrigins: [],
            catalog: {
                source: { mode: "local" },
                feedFile: resolve(backendRoot, "assets/feed/mindbox_feed.xml"),
            },
            sqlitePath: resolve(backendRoot, "data/catalog.sqlite"),
        });
    });

    it("преобразует числовые настройки и разбирает список разрешённых origin", async () => {
        const { app, config } = await buildApp({
            CATALOG_MODE: "remote",
            FEED_URL: "https://feed.example/catalog.xml",
            PORT: "3030",
            FEED_TIMEOUT_MS: "2000",
            CORS_ORIGINS: "https://client.example, http://localhost:5173, https://client.example",
        });
        await app.close();

        expect(config).toMatchObject({
            port: 3030,
            corsOrigins: ["https://client.example", "http://localhost:5173"],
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
        [{ CATALOG_MODE: "remote" }, "FEED_URL"],
        [{ CATALOG_MODE: "remote", FEED_URL: "file:///catalog.xml" }, "FEED_URL"],
        [{ CATALOG_MODE: "remote", FEED_URL: "https://user:password@feed.example" }, "FEED_URL"],
    ])("отклоняет настройки %j до открытия порта (%s)", async (env, name) => {
        await expect(buildApp(env)).rejects.toThrow(name);
    });
});
