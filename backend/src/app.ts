import {
    AccessJwtAdapter,
    Argon2idPasswordAdapter,
    AUTH_PREFIX,
    AuthService,
    authRoutes,
    CredentialsService,
    getAuthPathChannel,
    loadCommonPasswordCheck,
    refreshTokenCodec,
    SessionService,
    SqliteSessionRepository,
    startSessionCleanup,
} from "#src/auth/index";
import type { IRegistrationRepository } from "#src/auth/index";
import { SqliteSessionTransaction } from "#src/auth/infrastructure/index";
import { createRequirePermission, RoleManagementService } from "#src/authorization/index";
import { SqliteAuthorizationRepository } from "#src/authorization/infrastructure/index";
import { CatalogService, catalogRoutes, createFileFeedSource, createRemoteFeedSource } from "#src/catalog/index";
import { registerConfig } from "#src/config/env.config";
import { handleHttpError, healthRoutes, registerHttpErrors } from "#src/http/index";
import { OrdersService, ordersRoutes, SqliteOrderAccess } from "#src/orders/index";
import {
    assertDatabaseSchema,
    createDatabase,
    DatabaseSchemaError,
    writeSqliteTransaction,
} from "#src/shared/database/index";
import type { IUserRepository } from "#src/users/index";
import { SqliteUserRepository } from "#src/users/infrastructure/index";
import fastifyCors from "@fastify/cors";
import fastifyRateLimit from "@fastify/rate-limit";
import fastify, { LogController, type FastifyLoggerOptions } from "fastify";
import { randomBytes, randomUUID } from "node:crypto";
import { access } from "node:fs/promises";

export async function buildApp(env?: NodeJS.ProcessEnv, logStream?: FastifyLoggerOptions["stream"]) {
    const logger = { redact: ["err", "req"] };
    let trustLoopbackProxy = false;

    const app = fastify({
        logger: logStream ? { ...logger, stream: logStream } : logger,
        logController: new LogController({ disableRequestLogging: true, requestIdLogLabel: "traceId" }),
        requestIdHeader: false,
        genReqId: () => randomUUID(),
        frameworkErrors: handleHttpError,
        bodyLimit: 128 * 1024,
        requestTimeout: 30_000,
        trustProxy: (address, hop) => trustLoopbackProxy && hop === 0 && (address === "127.0.0.1" || address === "::1"),
        ajv: { customOptions: { coerceTypes: false, removeAdditional: false, useDefaults: false } },
    });

    try {
        const config = await registerConfig(app, env);
        const { webOrigins, sameSite } = config.authTransport;
        trustLoopbackProxy = config.authTransport.trustLoopbackProxy;
        app.log.level = config.logLevel;

        try {
            await access(config.sqlitePath);
        } catch (error) {
            throw new DatabaseSchemaError("Cannot access SQLITE_PATH. Run db:migrate for the configured database.", {
                cause: error,
            });
        }
        const database = createDatabase(config.sqlitePath);
        let stopSessionCleanup: (() => Promise<void>) | undefined;
        app.addHook("onClose", async () => {
            try {
                await stopSessionCleanup?.();
            } finally {
                await database.destroy();
            }
        });
        await assertDatabaseSchema(database);

        const sessionRepository = new SqliteSessionRepository(database);
        const sessions = new SessionService({
            repository: sessionRepository,
            access: new AccessJwtAdapter(config.auth),
            refresh: refreshTokenCodec,
            lifetimes: config.auth,
            now: Date.now,
            newId: randomUUID,
        });
        app.addHook("onReady", () => {
            stopSessionCleanup = startSessionCleanup(sessionRepository, () => app.log.warn("Session cleanup failed"));
        });

        const userRepository = new SqliteUserRepository(database);
        const users: IUserRepository = { findById: (id) => userRepository.findById(id) };
        const credentials = new CredentialsService({
            users: userRepository,
            hasher: new Argon2idPasswordAdapter(randomBytes),
            isCommonPassword: await loadCommonPasswordCheck(),
            now: () => new Date(),
            newUserId: randomUUID,
        });
        const registration: IRegistrationRepository = {
            writeRegistration: (operation) =>
                writeSqliteTransaction(database, "sessions", (transaction) => {
                    const authorization = new SqliteAuthorizationRepository(transaction);
                    return operation({
                        users: new SqliteUserRepository(transaction),
                        sessions: new SqliteSessionTransaction(transaction),
                        assignDefaultRole: (userId) => authorization.assignDefaultRole(userId),
                    });
                }),
        };
        const auth = new AuthService(credentials, registration, sessions);
        const authorization = new SqliteAuthorizationRepository(database);
        const requirePermission = createRequirePermission(sessions, authorization);
        const roleManagement = new RoleManagementService(
            { repository: authorization, now: Date.now, newId: randomUUID },
            sessions,
        );

        registerHttpErrors(app);
        app.addHook("onResponse", (request, reply, done) => {
            const level = reply.statusCode >= 500 ? "error" : "info";
            request.log[level](
                {
                    method: request.method,
                    route: request.routeOptions.url ?? null,
                    statusCode: reply.statusCode,
                    durationMs: reply.elapsedTime,
                },
                "Request completed",
            );
            done();
        });

        const corsOrigins = [...new Set([...config.corsOrigins, ...webOrigins])];
        app.register(fastifyCors, {
            delegator: (request, done) => {
                const { origin, "access-control-request-method": method } = request.headers;
                if (request.method === "OPTIONS" && (!origin || !method)) {
                    done(Object.assign(new Error("Invalid CORS preflight"), { statusCode: 400 }));
                    return;
                }

                const channel = getAuthPathChannel(request.url);
                if (channel === "native") {
                    done(null, { origin: false });
                    return;
                }
                if (channel === "web") {
                    done(null, {
                        origin: webOrigins,
                        methods: ["POST"],
                        allowedHeaders: ["Content-Type", "X-Catalog-CSRF"],
                        credentials: origin !== undefined && webOrigins.includes(origin),
                        exposedHeaders: ["Retry-After"],
                    });
                    return;
                }

                done(null, {
                    origin: corsOrigins,
                    methods: ["GET", "HEAD", "POST"],
                    allowedHeaders: ["Content-Type", "Authorization"],
                });
            },
        });
        app.register(fastifyRateLimit, { max: 120, timeWindow: "1 minute" });
        app.register(healthRoutes, { prefix: "/api" });

        const { source, feedFile, cacheTtlMs, ...limits } = config.catalog;
        const fileSource = source.mode === "local" ? "local" : "reserve";
        const file = createFileFeedSource(feedFile, limits, (event) => {
            app.log.warn({ source: fileSource, ...event }, "Catalog feed issue");
        });
        const catalog = new CatalogService(
            source.mode === "local"
                ? { mode: "local", file }
                : {
                      mode: "remote",
                      file,
                      primary: createRemoteFeedSource(source.feedUrl, limits, (event) => {
                          app.log.warn({ source: "primary", ...event }, "Catalog feed issue");
                      }),
                  },
            cacheTtlMs,
        );
        app.register(catalogRoutes, { prefix: "/api", catalog });

        app.register(authRoutes, { prefix: AUTH_PREFIX, auth, sessions, users, webOrigins, sameSite });
        const orders = new OrdersService({
            access: new SqliteOrderAccess(database, sessions),
            catalog,
            now: () => new Date(),
            newOrderId: randomUUID,
        });
        app.register(ordersRoutes, { prefix: "/api", orders, requirePermission });
        return {
            app,
            config,
            catalog,
            database,
            users,
            credentials,
            sessions,
            auth,
            requirePermission,
            roleManagement,
        };
    } catch (error) {
        await app.close();
        throw error;
    }
}
