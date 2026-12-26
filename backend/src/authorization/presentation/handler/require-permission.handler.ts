import { checkAccess, sendAccessError, sendAuthError } from "#src/auth/index";
import type { SessionService } from "#src/auth/index";
import type { IAccessSnapshot } from "#src/authorization/application/interface/authorization-repository.interface";
import { authorizeAccess } from "#src/authorization/application/service/access-permission.service";
import type { FastifyReply, FastifyRequest } from "fastify";

export function createRequirePermission(sessions: Pick<SessionService, "validateAccess">, snapshot: IAccessSnapshot) {
    return function requirePermission(code: string) {
        return async (request: FastifyRequest, reply: FastifyReply) => {
            reply.header("Cache-Control", "no-store");

            const result = await checkAccess(request, (token) =>
                snapshot
                    .readAccess((permissions, sessionLookup) =>
                        authorizeAccess(sessions, token, code, permissions, sessionLookup),
                    )
                    .catch(() => ({ status: "database-unavailable" }) as const),
            );

            if (result.status === "authorized") return result.identity;

            if (result.status === "permission-denied") {
                sendAuthError("PERMISSION_DENIED", request, reply);
            } else {
                sendAccessError(result.status, request, reply);
            }
            return null;
        };
    };
}
