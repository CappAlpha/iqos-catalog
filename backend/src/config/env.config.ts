import fastifyEnv from "@fastify/env";
import type { FastifyInstance, LogLevel } from "fastify";
import { resolve } from "node:path";

const PACKAGE_ROOT = resolve(import.meta.dirname, "../..");
const DEFAULT_SQLITE_PATH = "data/catalog.sqlite";

const EnvironmentSchema = {
    type: "object",
    additionalProperties: false,
    required: ["CATALOG_MODE"],
    properties: {
        HOST: { type: "string", minLength: 1, default: "127.0.0.1" },
        PORT: { type: "integer", minimum: 1, maximum: 65535, default: 3000 },
        NODE_ENV: { type: "string", enum: ["development", "test", "production"], default: "development" },
        LOG_LEVEL: {
            type: "string",
            enum: ["fatal", "error", "warn", "info", "debug", "trace", "silent"],
            default: "info",
        },
        CATALOG_MODE: { type: "string", enum: ["local", "remote"] },
        FEED_URL: { type: "string", minLength: 1 },
        FEED_FILE: { type: "string", minLength: 1, default: "assets/feed/mindbox_feed.xml" },
        FEED_TIMEOUT_MS: { type: "integer", minimum: 1, maximum: 60_000, default: 5_000 },
        FEED_CACHE_TTL_MS: { type: "integer", minimum: 1, maximum: 3_600_000, default: 60_000 },
        FEED_MAX_BYTES: { type: "integer", minimum: 1, maximum: 32 * 1024 * 1024, default: 2 * 1024 * 1024 },
        SQLITE_PATH: { type: "string", minLength: 1, default: DEFAULT_SQLITE_PATH },
        CORS_ORIGINS: { type: "string", default: "" },
    },
};

interface IEnvironment {
    HOST: string;
    PORT: number;
    NODE_ENV: "development" | "test" | "production";
    LOG_LEVEL: LogLevel | "silent";
    CATALOG_MODE: "local" | "remote";
    FEED_URL?: string;
    FEED_FILE: string;
    FEED_TIMEOUT_MS: number;
    FEED_CACHE_TTL_MS: number;
    FEED_MAX_BYTES: number;
    SQLITE_PATH: string;
    CORS_ORIGINS: string;
}

export class EnvironmentConfigError extends Error {}

export function resolveSqlitePath(value = DEFAULT_SQLITE_PATH): string {
    if (!value.trim()) throw new EnvironmentConfigError("SQLITE_PATH must contain a file path");

    return resolve(PACKAGE_ROOT, value);
}

function parseCorsOrigins(value: string): string[] {
    if (!value.trim()) return [];

    const origins = value.split(",").map((origin) => origin.trim());
    for (const origin of origins) {
        const url = URL.parse(origin);
        if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.origin !== origin) {
            throw new EnvironmentConfigError("CORS_ORIGINS must contain HTTP(S) origins without paths");
        }
    }

    return [...new Set(origins)];
}

function parseFeedUrl(value: string | undefined): string {
    const url = value && URL.parse(value);
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
        throw new EnvironmentConfigError("FEED_URL must be an HTTP(S) URL without credentials in remote mode");
    }

    return url.href;
}

export async function registerConfig(app: FastifyInstance, env: NodeJS.ProcessEnv = process.env) {
    try {
        await app.register(fastifyEnv, { schema: EnvironmentSchema, data: env, env: false, dotenv: false });
    } catch (error) {
        if (error instanceof Error && "errors" in error) {
            throw new EnvironmentConfigError(error.message);
        }
        throw error;
    }

    const values = app.getEnvs<IEnvironment>();
    const source =
        values.CATALOG_MODE === "remote"
            ? { mode: values.CATALOG_MODE, feedUrl: parseFeedUrl(values.FEED_URL) }
            : { mode: values.CATALOG_MODE };

    return {
        host: values.HOST,
        port: values.PORT,
        nodeEnv: values.NODE_ENV,
        logLevel: values.LOG_LEVEL,
        corsOrigins: parseCorsOrigins(values.CORS_ORIGINS),
        catalog: {
            source,
            feedFile: resolve(PACKAGE_ROOT, values.FEED_FILE),
            timeoutMs: values.FEED_TIMEOUT_MS,
            cacheTtlMs: values.FEED_CACHE_TTL_MS,
            maxBytes: values.FEED_MAX_BYTES,
        },
        sqlitePath: resolveSqlitePath(values.SQLITE_PATH),
    };
}
