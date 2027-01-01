import { MAX_ACCESS_TOKEN_LENGTH } from "#src/auth/application/interface/session-tokens.interface";
import type { SessionService } from "#src/auth/application/service/session.service";
import { sendAuthError } from "#src/auth/presentation/handler/auth-error.handler";
import type { FastifyReply, FastifyRequest } from "fastify";

const BearerPattern = /^Bearer +([A-Za-z0-9_.-]+)$/iu;

const AccessErrors = {
    "auth-required": "AUTH_REQUIRED",
    "invalid-access": "INVALID_ACCESS",
    "access-expired": "ACCESS_EXPIRED",
    "invalid-session": "SESSION_INVALID",
    "database-unavailable": "DATABASE_UNAVAILABLE",
} as const;

export async function checkAccess<T>(request: FastifyRequest, validateAccess: (token: string) => Promise<T>) {
    const raw = request.raw.rawHeaders;
    const authorization: string[] = [];
    for (let index = 0; index < raw.length; index += 2) {
        if (raw[index]?.toLowerCase() === "authorization") authorization.push(raw[index + 1] ?? "");
    }

    const [header] = authorization;
    if (header === undefined) return { status: "auth-required" } as const;
    const token =
        authorization.length === 1 && header.length <= MAX_ACCESS_TOKEN_LENGTH + "Bearer ".length
            ? BearerPattern.exec(header)?.[1]
            : undefined;
    return token ? validateAccess(token) : ({ status: "invalid-access" } as const);
}

export function sendAccessError(status: keyof typeof AccessErrors, request: FastifyRequest, reply: FastifyReply) {
    if (status !== "database-unavailable") reply.header("WWW-Authenticate", "Bearer");
    return sendAuthError(AccessErrors[status], request, reply);
}

export async function authenticateAccess(request: FastifyRequest, reply: FastifyReply, sessions: SessionService) {
    reply.header("Cache-Control", "no-store");

    const result = await checkAccess(request, (token) => sessions.validateAccess(token));
    if (result.status === "authorized") return result.identity;

    sendAccessError(result.status, request, reply);
    return null;
}
