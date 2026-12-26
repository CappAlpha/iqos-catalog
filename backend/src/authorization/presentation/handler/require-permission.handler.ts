import { checkAccess, sendAccessError, sendAuthError } from "#src/auth/index";
import type { SessionService } from "#src/auth/index";
import type { IAccessSnapshot } from "#src/authorization/application/interface/authorization-repository.interface";
import { AuthorizationService } from "#src/authorization/application/service/authorization.service";
import type { FastifyReply, FastifyRequest } from "fastify";

export function createRequirePermission(sessions: Pick<SessionService, "validateAccess">, snapshot: IAccessSnapshot) {
    return function requirePermission(code: string) {
        return async (request: FastifyRequest, reply: FastifyReply) => {
            reply.header("Cache-Control", "no-store");

            const result = await checkAccess(request, (token) =>
                snapshot
                    .readAccess(async (permissions, sessionLookup) => {
                        const access = await sessions.validateAccess(token, sessionLookup);
                        if (access.status !== "authorized") return access;

                        const authorization = new AuthorizationService(permissions);
                        const isAllowed = await authorization.hasPermission(access.identity.userId, code);
                        return isAllowed ? access : ({ status: "permission-denied" } as const);
                    })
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
