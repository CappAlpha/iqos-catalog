import type { SessionService } from "#src/auth/index";
import type {
    IRoleRepository,
    IRoleTransaction,
} from "#src/authorization/application/interface/authorization-repository.interface";
import { AuthorizationService } from "#src/authorization/application/service/authorization.service";
import { normalizeUserId, Permission } from "#src/authorization/domain/type/authorization.type";
import type { IRoleAudit, TRoleAction, TRoleDenial } from "#src/authorization/domain/type/authorization.type";

interface IRoleDependencies {
    readonly repository: IRoleRepository;
    readonly now: () => number;
    readonly newId: () => string;
}

type TRoleChangeResult = { status: "changed" | "unchanged" } | { status: TRoleDenial | "database-unavailable" };
type TAuditContext = Omit<IRoleAudit, "id" | "createdAt" | "reason" | "actorUserId">;

function createAudit(
    dependencies: IRoleDependencies,
    context: TAuditContext,
    actorUserId: string | null,
    reason: TRoleDenial | null,
): IRoleAudit {
    return { ...context, id: dependencies.newId(), createdAt: dependencies.now(), actorUserId, reason };
}

async function applyAdminChange(
    transaction: IRoleTransaction,
    userId: string,
    event: IRoleAudit,
): Promise<{ status: "changed" }> {
    await transaction.changeAdmin(userId, event.action);
    await transaction.sessions.revokeAll(userId, event.createdAt, "role-changed");
    await transaction.appendAudit(event);
    return { status: "changed" };
}

export async function bootstrapAdmin(targetId: string, dependencies: IRoleDependencies): Promise<TRoleChangeResult> {
    const { repository, newId } = dependencies;
    const targetUserId = normalizeUserId(targetId);
    const audit: TAuditContext = {
        operationId: newId(),
        actorKind: "local-operator",
        targetUserId,
        action: "assign",
        roleCode: "admin",
    };

    const result = await repository.writeRoles(async (transaction) => {
        if ((await transaction.countAdmins()) > 0) return { status: "admin-already-exists" } as const;
        if (!targetUserId || !(await transaction.userExists(targetUserId)))
            return { status: "invalid-target" } as const;

        return applyAdminChange(transaction, targetUserId, createAudit(dependencies, audit, null, null));
    });

    if (result.status !== "changed") {
        await repository.appendAudit(createAudit(dependencies, audit, null, result.status));
    }
    return result;
}

export class RoleManagementService {
    private readonly dependencies: IRoleDependencies;
    private readonly sessions: Pick<SessionService, "validateAccess">;

    public constructor(dependencies: IRoleDependencies, sessions: Pick<SessionService, "validateAccess">) {
        this.dependencies = dependencies;
        this.sessions = sessions;
    }

    public assignRole(accessToken: string, targetId: string, roleCode: string): Promise<TRoleChangeResult> {
        return this.changeRole(accessToken, targetId, roleCode, "assign");
    }

    public revokeRole(accessToken: string, targetId: string, roleCode: string): Promise<TRoleChangeResult> {
        return this.changeRole(accessToken, targetId, roleCode, "revoke");
    }

    private async changeRole(
        accessToken: string,
        targetId: string,
        roleCode: string,
        action: TRoleAction,
    ): Promise<TRoleChangeResult> {
        const { repository, newId } = this.dependencies;
        const targetUserId = normalizeUserId(targetId);
        const audit: TAuditContext = {
            operationId: newId(),
            actorKind: "user",
            targetUserId,
            action,
            roleCode: roleCode === "admin" || roleCode === "user" ? roleCode : null,
        };
        let actorUserId: string | null = null;
        const result = await repository.writeRoles(async (transaction): Promise<TRoleChangeResult> => {
            const access = await this.sessions.validateAccess(accessToken, transaction.sessions);
            if (access.status === "database-unavailable") return { status: access.status };
            if (access.status !== "authorized") return { status: "invalid-session" };

            actorUserId = access.identity.userId;
            const authorization = new AuthorizationService(transaction.permissions);
            if (!(await authorization.hasPermission(actorUserId, Permission.RolesAssign))) {
                return { status: "permission-denied" };
            }
            if (roleCode !== "admin") return { status: "role-not-assignable" };
            if (targetUserId === actorUserId) return { status: "self-change" };
            if (!targetUserId || !(await transaction.userExists(targetUserId))) return { status: "invalid-target" };

            const isAdmin = await transaction.isAdmin(targetUserId);
            if (isAdmin === (action === "assign")) return { status: "unchanged" };
            if (action === "revoke" && (await transaction.countAdmins()) <= 1) return { status: "last-admin" };

            return applyAdminChange(
                transaction,
                targetUserId,
                createAudit(this.dependencies, audit, actorUserId, null),
            );
        });

        const { status } = result;
        if (status !== "changed" && status !== "unchanged" && status !== "database-unavailable") {
            await repository.appendAudit(createAudit(this.dependencies, audit, actorUserId, status));
        }
        return result;
    }
}
