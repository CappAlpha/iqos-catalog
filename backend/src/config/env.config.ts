import fastifyEnv from "@fastify/env";
import type { FastifyInstance, LogLevel } from "fastify";
import { resolve } from "node:path";

const PACKAGE_ROOT = resolve(import.meta.dirname, "../..");
const DEFAULT_SQLITE_PATH = "data/catalog.sqlite";
const MAX_AUTH_TTL_SECONDS = 365 * 24 * 60 * 60;
const SigningKeyIdPattern = /^[A-Za-z0-9_-]{1,64}$/u;
const Base64UrlPattern = /^[A-Za-z0-9_-]+$/u;

const EnvironmentSchema = {
    type: "object",
    additionalProperties: false,
    required: ["CATALOG_MODE", "AUTH_ISSUER", "AUTH_AUDIENCE", "AUTH_ACTIVE_KID", "AUTH_SIGNING_KEYS"],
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
        AUTH_WEB_ORIGINS: { type: "string", default: "" },
        AUTH_WEB_COOKIE_SAME_SITE: { type: "string", enum: ["Strict", "None"], default: "Strict" },
        AUTH_TRUST_LOOPBACK_PROXY: { type: "boolean", default: false },
        AUTH_ISSUER: { type: "string", minLength: 1, maxLength: 256 },
        AUTH_AUDIENCE: { type: "string", minLength: 1, maxLength: 256 },
        AUTH_ACTIVE_KID: { type: "string", minLength: 1, maxLength: 64 },
        AUTH_SIGNING_KEYS: { type: "string", minLength: 1, maxLength: 16_384 },
        AUTH_ACCESS_TTL_SECONDS: { type: "integer", minimum: 1, maximum: MAX_AUTH_TTL_SECONDS, default: 900 },
        AUTH_IDLE_TTL_SECONDS: { type: "integer", minimum: 1, maximum: MAX_AUTH_TTL_SECONDS, default: 604_800 },
        AUTH_ABSOLUTE_TTL_SECONDS: { type: "integer", minimum: 1, maximum: MAX_AUTH_TTL_SECONDS, default: 2_592_000 },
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
    AUTH_WEB_ORIGINS: string;
    AUTH_WEB_COOKIE_SAME_SITE: "Strict" | "None";
    AUTH_TRUST_LOOPBACK_PROXY: boolean;
    AUTH_ISSUER: string;
    AUTH_AUDIENCE: string;
    AUTH_ACTIVE_KID: string;
    AUTH_SIGNING_KEYS: string;
    AUTH_ACCESS_TTL_SECONDS: number;
    AUTH_IDLE_TTL_SECONDS: number;
    AUTH_ABSOLUTE_TTL_SECONDS: number;
}

export class EnvironmentConfigError extends Error {}

export function resolveSqlitePath(value = DEFAULT_SQLITE_PATH): string {
    if (!value.trim()) throw new EnvironmentConfigError("SQLITE_PATH must contain a file path");

    return resolve(PACKAGE_ROOT, value);
}

function parseCorsOrigins(value: string, setting: "CORS_ORIGINS" | "AUTH_WEB_ORIGINS"): string[] {
    if (!value.trim()) return [];

    const allowsHttp = setting === "CORS_ORIGINS";
    const origins = value.split(",").map((origin) => origin.trim());
    for (const origin of origins) {
        const url = URL.parse(origin);
        const isAllowedProtocol = url?.protocol === "https:" || (allowsHttp && url?.protocol === "http:");
        if (!isAllowedProtocol || url?.origin !== origin) {
            const protocols = allowsHttp ? "HTTP(S)" : "HTTPS";
            throw new EnvironmentConfigError(`${setting} must contain ${protocols} origins without paths`);
        }
    }

    return [...new Set(origins)];
}

function parseAuthTransport(values: IEnvironment) {
    const trustLoopbackProxy = values.AUTH_TRUST_LOOPBACK_PROXY;
    if (trustLoopbackProxy && values.HOST !== "127.0.0.1" && values.HOST !== "::1") {
        throw new EnvironmentConfigError("AUTH_TRUST_LOOPBACK_PROXY requires HOST to be 127.0.0.1 or ::1");
    }

    return {
        trustLoopbackProxy,
        webOrigins: parseCorsOrigins(values.AUTH_WEB_ORIGINS, "AUTH_WEB_ORIGINS"),
        sameSite: values.AUTH_WEB_COOKIE_SAME_SITE,
    };
}

function parseFeedUrl(value: string | undefined): string {
    const url = value && URL.parse(value);
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
        throw new EnvironmentConfigError("FEED_URL must be an HTTP(S) URL without credentials in remote mode");
    }

    return url.href;
}

function parseSigningKeys(value: string): ReadonlyMap<string, Uint8Array> {
    const invalid = () =>
        new EnvironmentConfigError(
            "AUTH_SIGNING_KEYS must be a non-empty JSON array of unique kid/key pairs with base64url keys of at least 32 bytes",
        );
    let entries: unknown;
    try {
        entries = JSON.parse(value);
    } catch {
        throw invalid();
    }

    if (!Array.isArray(entries) || entries.length === 0) throw invalid();

    const keys = new Map<string, Uint8Array>();
    const keyValues = new Set<string>();
    for (const entry of entries as unknown[]) {
        if (
            typeof entry !== "object" ||
            entry === null ||
            !("kid" in entry) ||
            typeof entry.kid !== "string" ||
            !SigningKeyIdPattern.test(entry.kid) ||
            !("key" in entry) ||
            typeof entry.key !== "string" ||
            !Base64UrlPattern.test(entry.key) ||
            keys.has(entry.kid) ||
            keyValues.has(entry.key)
        ) {
            throw invalid();
        }

        const key = Buffer.from(entry.key, "base64url");
        if (key.length < 32 || key.toString("base64url") !== entry.key) throw invalid();
        keys.set(entry.kid, key);
        keyValues.add(entry.key);
    }
    return keys;
}

function parseAuthConfig(values: IEnvironment) {
    const {
        AUTH_ISSUER: issuer,
        AUTH_AUDIENCE: audience,
        AUTH_ACTIVE_KID: activeKid,
        AUTH_SIGNING_KEYS: keySource,
        AUTH_ACCESS_TTL_SECONDS: accessTtlSeconds,
        AUTH_IDLE_TTL_SECONDS: idleTtlSeconds,
        AUTH_ABSOLUTE_TTL_SECONDS: absoluteTtlSeconds,
    } = values;

    if (!issuer.trim() || issuer !== issuer.trim()) {
        throw new EnvironmentConfigError("AUTH_ISSUER must be non-empty and have no surrounding whitespace");
    }
    if (!audience.trim() || audience !== audience.trim()) {
        throw new EnvironmentConfigError("AUTH_AUDIENCE must be non-empty and have no surrounding whitespace");
    }
    if (accessTtlSeconds >= idleTtlSeconds || idleTtlSeconds > absoluteTtlSeconds) {
        throw new EnvironmentConfigError(
            "Expected AUTH_ACCESS_TTL_SECONDS < AUTH_IDLE_TTL_SECONDS <= AUTH_ABSOLUTE_TTL_SECONDS",
        );
    }
    const signingKeys = parseSigningKeys(keySource);
    if (!signingKeys.has(activeKid)) {
        throw new EnvironmentConfigError("AUTH_ACTIVE_KID must identify a key in AUTH_SIGNING_KEYS");
    }

    return { issuer, audience, activeKid, signingKeys, accessTtlSeconds, idleTtlSeconds, absoluteTtlSeconds };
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
        corsOrigins: parseCorsOrigins(values.CORS_ORIGINS, "CORS_ORIGINS"),
        auth: parseAuthConfig(values),
        authTransport: parseAuthTransport(values),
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
