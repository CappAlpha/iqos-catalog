import { PasswordHasherBusyError } from "#src/auth/infrastructure/adapter/argon2id-password.adapter";
import { handleHttpError, sendHttpError } from "#src/http/index";
import { getSqliteError } from "#src/shared/database/index";
import type { FastifyReply, FastifyRequest } from "fastify";

const AuthErrors = {
    AUTH_REQUIRED: { status: 401, message: "An access token is required" },
    INVALID_ACCESS: { status: 401, message: "The access token is invalid" },
    ACCESS_EXPIRED: { status: 401, message: "The access token has expired" },
    SESSION_INVALID: { status: 401, message: "The session is invalid" },
    INVALID_CREDENTIALS: { status: 401, message: "The username or password is invalid" },
    HTTPS_REQUIRED: { status: 403, message: "This operation requires HTTPS" },
    ORIGIN_FORBIDDEN: { status: 403, message: "The request origin or CSRF header is not allowed" },
    PERMISSION_DENIED: { status: 403, message: "The operation is not allowed" },
    REGISTRATION_UNAVAILABLE: { status: 409, message: "Registration is unavailable for this username" },
    DATABASE_UNAVAILABLE: { status: 503, message: "The database is temporarily unavailable" },
} as const;

const DatabaseUnavailablePattern =
    /^SQLITE_(?:BUSY|LOCKED|CANTOPEN|IOERR|READONLY|FULL|CORRUPT|NOTADB|PROTOCOL)(?:_|$)/u;

export function sendAuthError(code: keyof typeof AuthErrors, request: FastifyRequest, reply: FastifyReply) {
    const { status, message } = AuthErrors[code];
    return reply.code(status).send({ error: { code, message, traceId: request.id } });
}

export function sendAuthRateLimit(retryAfter: number, request: FastifyRequest, reply: FastifyReply) {
    reply.header("Retry-After", String(retryAfter));
    return sendHttpError(429, request, reply);
}

export function handleAuthError(error: unknown, request: FastifyRequest, reply: FastifyReply) {
    if (error instanceof PasswordHasherBusyError) return sendAuthRateLimit(1, request, reply);

    const code = getSqliteError(error)?.code;
    const isPoolTimeout = error instanceof Error && error.name === "KnexTimeoutError";
    if (isPoolTimeout || (code && DatabaseUnavailablePattern.test(code))) {
        return sendAuthError("DATABASE_UNAVAILABLE", request, reply);
    }

    return handleHttpError(error, request, reply);
}
