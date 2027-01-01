import type { ISessionTransaction, SessionService } from "#src/auth/index";
import type { IPermissionRepository } from "#src/authorization/application/interface/authorization-repository.interface";
import { AuthorizationService } from "#src/authorization/application/service/authorization.service";

export async function authorizeAccess(
    sessions: Pick<SessionService, "validateAccess">,
    token: string,
    code: string,
    permissions: IPermissionRepository,
    sessionLookup: Pick<ISessionTransaction, "findSession">,
) {
    const access = await sessions.validateAccess(token, sessionLookup);
    if (access.status !== "authorized") return access;

    const authorization = new AuthorizationService(permissions);
    const isAllowed = await authorization.hasPermission(access.identity.userId, code);
    return isAllowed ? access : ({ status: "permission-denied" } as const);
}

export type TAccessDenial = Exclude<Awaited<ReturnType<typeof authorizeAccess>>, { status: "authorized" }>;
