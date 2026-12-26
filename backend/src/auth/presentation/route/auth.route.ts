import type { AuthService } from "#src/auth/application/service/auth.service";
import type { SessionService } from "#src/auth/application/service/session.service";
import type { TSessionChannel } from "#src/auth/domain/type/session.type";
import { readWebRefreshCookie, setWebRefreshCookie } from "#src/auth/presentation/adapter/web-refresh-cookie.adapter";
import { authenticateAccess } from "#src/auth/presentation/handler/access-authentication.handler";
import { handleAuthError, sendAuthError, sendAuthRateLimit } from "#src/auth/presentation/handler/auth-error.handler";
import {
    AuthCredentialsSchema,
    AuthEmptyObjectSchema,
    AuthErrorResponses,
    MeResponseSchema,
    NativeRefreshBodySchema,
    NativeTokenResponseSchema,
    WebTokenResponseSchema,
} from "#src/auth/presentation/schema/auth.schema";
import { createAuthRateLimit } from "#src/auth/presentation/service/auth-rate-limit.service";
import { sendHttpError } from "#src/http/index";
import { normalizeUsername, type IUser, type IUserRepository } from "#src/users/index";
import type { FastifyPluginCallback, FastifyReply, onRequestHookHandler } from "fastify";

interface IAuthRouteOptions {
    auth: AuthService;
    sessions: SessionService;
    users: IUserRepository;
}

interface ICredentialsBody {
    username: string;
    password: string;
}

interface IRefreshBody {
    refreshToken?: string;
}

interface IIssuedSession {
    user: Pick<IUser, "id" | "username">;
    pair: Awaited<ReturnType<SessionService["create"]>>;
}

const AUTH_BODY_LIMIT = 8 * 1024;
const NoContentSchema = { type: "null" };
const SourceLimits = { register: 5, login: 10, refresh: 30, logout: 30, me: 60, logoutAll: 10 };
const UsernameLimits = { register: 3, login: 5 };
const RouteOptions = { config: { rateLimit: false }, bodyLimit: AUTH_BODY_LIMIT } as const;
const QuerySchema = { querystring: AuthEmptyObjectSchema };

function limitSource(maxRequests: number): onRequestHookHandler {
    const limit = createAuthRateLimit(maxRequests);
    return (request, reply, done) => {
        const retryAfter = limit(request.ip);
        if (retryAfter > 0) {
            sendAuthRateLimit(retryAfter, request, reply);
            return;
        }
        done();
    };
}

function sendTokens(reply: FastifyReply, status: 200 | 201, channel: TSessionChannel, { user, pair }: IIssuedSession) {
    const now = Date.now();
    const dto = {
        user: { id: user.id, username: user.username },
        accessToken: pair.accessToken,
        tokenType: "Bearer",
        expiresIn: Math.max(0, pair.accessExpiresAt - Math.floor(now / 1_000)),
    };
    if (channel === "native") return reply.code(status).send({ ...dto, refreshToken: pair.refreshToken });

    setWebRefreshCookie(reply, pair.refreshToken, Math.max(0, Math.floor((pair.refreshExpiresAt - now) / 1_000)));
    return reply.code(status).send(dto);
}

export const authRoutes: FastifyPluginCallback<IAuthRouteOptions> = (app, { auth, sessions, users }, done) => {
    const limitRegister = limitSource(SourceLimits.register);
    const limitLogin = limitSource(SourceLimits.login);
    const limitRefresh = limitSource(SourceLimits.refresh);
    const limitLogout = limitSource(SourceLimits.logout);
    const limitRegisterName = createAuthRateLimit(UsernameLimits.register);
    const limitLoginName = createAuthRateLimit(UsernameLimits.login);

    app.setErrorHandler(handleAuthError);
    app.addHook("onRequest", (request, reply, next) => {
        reply.header("Cache-Control", "no-store");
        const mediaType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
        if (request.method === "POST" && mediaType !== "application/json") {
            sendHttpError(415, request, reply);
            return;
        }
        next();
    });

    for (const channel of ["web", "native"] as const) {
        const prefix = channel === "web" ? "" : "/native";
        const tokenSchema = channel === "web" ? WebTokenResponseSchema : NativeTokenResponseSchema;
        const refreshSchema = channel === "web" ? AuthEmptyObjectSchema : NativeRefreshBodySchema;

        for (const action of ["register", "login"] as const) {
            const isRegistration = action === "register";
            const successStatus = isRegistration ? 201 : 200;
            const limitUsername = isRegistration ? limitRegisterName : limitLoginName;

            app.post<{ Body: ICredentialsBody }>(`${prefix}/${action}`, {
                ...RouteOptions,
                schema: {
                    ...QuerySchema,
                    body: AuthCredentialsSchema,
                    response: { ...AuthErrorResponses, [successStatus]: tokenSchema },
                },
                onRequest: isRegistration ? limitRegister : limitLogin,
                handler: async (request, reply) => {
                    const { username, password } = request.body;
                    const retryAfter = limitUsername(normalizeUsername(username)?.usernameKey ?? "");
                    if (retryAfter > 0) return sendAuthRateLimit(retryAfter, request, reply);

                    const result = await auth[action](username, password, channel);
                    switch (result.status) {
                        case "issued":
                            return sendTokens(reply, successStatus, channel, result);
                        case "invalid-input":
                            return sendHttpError(400, request, reply);
                        case "duplicate":
                            return sendAuthError("REGISTRATION_UNAVAILABLE", request, reply);
                        case "invalid-credentials":
                            return sendAuthError("INVALID_CREDENTIALS", request, reply);
                    }
                },
            });
        }

        for (const action of ["refresh", "logout"] as const) {
            const isRefresh = action === "refresh";
            app.post<{ Body: IRefreshBody }>(`${prefix}/${action}`, {
                ...RouteOptions,
                schema: {
                    ...QuerySchema,
                    body: refreshSchema,
                    response: {
                        ...AuthErrorResponses,
                        ...(isRefresh ? { 200: tokenSchema } : { 204: NoContentSchema }),
                    },
                },
                onRequest: isRefresh ? limitRefresh : limitLogout,
                handler: async (request, reply) => {
                    const token =
                        channel === "web" ? readWebRefreshCookie(request.headers.cookie) : request.body.refreshToken;
                    if (token === null) return sendHttpError(400, request, reply);

                    if (isRefresh) {
                        if (!token) return sendAuthError("SESSION_INVALID", request, reply);

                        const result = await sessions.refresh(token, channel);
                        if (result.status === "invalid-session")
                            return sendAuthError("SESSION_INVALID", request, reply);

                        return sendTokens(reply, 200, channel, result);
                    }

                    if (token) await sessions.revoke(token, channel);
                    if (channel === "web") setWebRefreshCookie(reply, "", 0);
                    return reply.code(204).send();
                },
            });
        }
    }

    app.get("/me", {
        ...RouteOptions,
        schema: { ...QuerySchema, response: { ...AuthErrorResponses, 200: MeResponseSchema } },
        onRequest: limitSource(SourceLimits.me),
        handler: async (request, reply) => {
            const identity = await authenticateAccess(request, reply, sessions);
            if (!identity) return reply;

            const user = await users.findById(identity.userId);
            if (!user) return sendAuthError("SESSION_INVALID", request, reply);

            return { user: { id: user.id, username: user.username } };
        },
    });

    app.post("/logout-all", {
        ...RouteOptions,
        schema: {
            ...QuerySchema,
            body: AuthEmptyObjectSchema,
            response: { ...AuthErrorResponses, 204: NoContentSchema },
        },
        onRequest: limitSource(SourceLimits.logoutAll),
        handler: async (request, reply) => {
            const identity = await authenticateAccess(request, reply, sessions);
            if (!identity) return reply;
            if (!(await sessions.revokeAll(identity))) return sendAuthError("SESSION_INVALID", request, reply);

            return reply.code(204).send();
        },
    });

    done();
};
