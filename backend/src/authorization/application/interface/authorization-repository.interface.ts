import type { ISessionTransaction } from "#src/auth/index";
import type { IRoleAudit, TPermission, TRoleAction } from "#src/authorization/domain/type/authorization.type";

export interface IPermissionRepository {
    hasPermission(userId: string, permission: TPermission): Promise<boolean>;
}

export type TAccessReader<T> = (
    permissions: IPermissionRepository,
    sessions: Pick<ISessionTransaction, "findSession">,
) => Promise<T>;

export interface IAccessSnapshot {
    readAccess<T>(operation: TAccessReader<T>): Promise<T>;
}

export interface IRoleTransaction {
    readonly permissions: IPermissionRepository;
    readonly sessions: Pick<ISessionTransaction, "findSession" | "revokeAll">;
    userExists(userId: string): Promise<boolean>;
    isAdmin(userId: string): Promise<boolean>;
    countAdmins(): Promise<number>;
    changeAdmin(userId: string, action: TRoleAction): Promise<void>;
    appendAudit(event: IRoleAudit): Promise<void>;
}

export interface IRoleRepository {
    writeRoles<T>(operation: (transaction: IRoleTransaction) => Promise<T>): Promise<T>;
    appendAudit(event: IRoleAudit): Promise<void>;
}
