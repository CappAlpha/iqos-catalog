import { MAX_ACCESS_TOKEN_LENGTH } from "#src/auth/application/interface/session-tokens.interface";
import type { SessionService } from "#src/auth/application/service/session.service";
import type { FastifyReply, FastifyRequest } from "fastify";

const BearerPattern = /^Bearer +([A-Za-z0-9_.-]+)$/iu;

const AccessErrors = {
    "auth-required": { status: 401, code: "AUTH_REQUIRED", message: "An access token is required" },
    "invalid-access": { status: 401, code: "INVALID_ACCESS", message: "The access token is invalid" },
    "access-expired": { status: 401, code: "ACCESS_EXPIRED", message: "The access token has expired" },
    "invalid-session": { status: 401, code: "SESSION_INVALID", message: "The session is invalid" },
    "database-unavailable": {
        status: 503,
        code: "DATABASE_UNAVAILABLE",
        message: "The database is temporarily unavailable",
    },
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

    const { status, code, message } = AccessErrors[rejection];
    if (status === 401) reply.header("WWW-Authenticate", "Bearer");
    reply.code(status).send({ error: { code, message, traceId: request.id } });
    return null;
}
