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

export async function authenticateAccess(request: FastifyRequest, reply: FastifyReply, sessions: SessionService) {
    reply.header("Cache-Control", "no-store");

    const raw = request.raw.rawHeaders;
    const authorization: string[] = [];
    for (let index = 0; index < raw.length; index += 2) {
        if (raw[index]?.toLowerCase() === "authorization") authorization.push(raw[index + 1] ?? "");
    }

    const [header] = authorization;
    let rejection: keyof typeof AccessErrors;
    if (header === undefined) {
        rejection = "auth-required";
    } else {
        const token =
            authorization.length === 1 && header.length <= MAX_ACCESS_TOKEN_LENGTH + "Bearer ".length
                ? BearerPattern.exec(header)?.[1]
                : undefined;
        if (token) {
            const result = await sessions.validateAccess(token);
            if (result.status === "authorized") return result.identity;
            rejection = result.status;
        } else {
            rejection = "invalid-access";
        }
    }

    if (rejection !== "database-unavailable") reply.header("WWW-Authenticate", "Bearer");
    sendAuthError(AccessErrors[rejection], request, reply);
    return null;
}
