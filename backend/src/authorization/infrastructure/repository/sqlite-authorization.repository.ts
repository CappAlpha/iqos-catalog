import { SqliteSessionTransaction } from "#src/auth/infrastructure/index";
import type {
    IAccessSnapshot,
    IPermissionRepository,
    IRoleRepository,
    IRoleTransaction,
    TAccessReader,
} from "#src/authorization/application/interface/authorization-repository.interface";
import type { IRoleAudit, TPermission } from "#src/authorization/domain/type/authorization.type";
import { writeSqliteTransaction } from "#src/shared/database/index";
import type { Knex } from "knex";

interface IRoleRow {
    id: number;
    code: string;
}

export class SqliteAuthorizationRepository implements IPermissionRepository, IRoleRepository, IAccessSnapshot {
    private readonly database: Knex;

    public constructor(database: Knex) {
        this.database = database;
    }

    public async hasPermission(userId: string, permission: TPermission): Promise<boolean> {
        const grant = await this.database("user_roles")
            .join("role_permissions", "role_permissions.role_id", "user_roles.role_id")
            .join("permissions", "permissions.id", "role_permissions.permission_id")
            .where({ "user_roles.user_id": userId, "permissions.code": permission })
            .first<{ id: number }>("permissions.id");
        return grant !== undefined;
    }

    public async assignDefaultRole(userId: string): Promise<void> {
        const role = await this.database<IRoleRow>("roles").where({ code: "user" }).first("id");
        if (!role) throw new Error("Missing required user role");

        await this.database("user_roles").insert({ user_id: userId, role_id: role.id });
    }

    public readAccess<T>(operation: TAccessReader<T>): Promise<T> {
        return this.database.transaction((transaction) =>
            operation(new SqliteAuthorizationRepository(transaction), new SqliteSessionTransaction(transaction)),
        );
    }

    public writeRoles<T>(operation: (transaction: IRoleTransaction) => Promise<T>): Promise<T> {
        return writeSqliteTransaction(this.database, "roles", async (transaction) => {
            const repository = new SqliteAuthorizationRepository(transaction);
            const admin = await transaction<IRoleRow>("roles").where({ code: "admin" }).first("id");
            if (!admin) throw new Error("Missing required admin role");

            const adminUsers = () => transaction("user_roles").where({ role_id: admin.id });
            return operation({
                permissions: repository,
                sessions: new SqliteSessionTransaction(transaction),
                userExists: async (id) => Boolean(await transaction("users").where({ id }).first("id")),
                isAdmin: async (userId) => Boolean(await adminUsers().where({ user_id: userId }).first("user_id")),
                countAdmins: async () => {
                    const row = await adminUsers().count<{ count: number }[]>("* as count").first();
                    if (!row) throw new Error("Unable to count admin assignments");
                    return row.count;
                },
                changeAdmin: async (userId, action) => {
                    if (action === "assign") {
                        await transaction("user_roles").insert({ user_id: userId, role_id: admin.id });
                    } else {
                        await adminUsers().where({ user_id: userId }).delete();
                    }
                },
                appendAudit: (event) => repository.insertAudit(event),
            });
        });
    }

    public appendAudit(event: IRoleAudit): Promise<void> {
        return writeSqliteTransaction(this.database, "role_audit", (transaction) =>
            new SqliteAuthorizationRepository(transaction).insertAudit(event),
        );
    }

    private async insertAudit(event: IRoleAudit): Promise<void> {
        await this.database("role_audit").insert({
            id: event.id,
            created_at: new Date(event.createdAt).toISOString(),
            actor_kind: event.actorKind,
            actor_user_id: event.actorUserId,
            target_user_id: event.targetUserId,
            action: event.action,
            role_code: event.roleCode,
            operation_id: event.operationId,
            outcome: event.reason === null ? "changed" : "denied",
            reason: event.reason,
        });
    }
}
