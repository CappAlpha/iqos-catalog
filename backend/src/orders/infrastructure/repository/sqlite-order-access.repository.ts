import type { SessionService } from "#src/auth/index";
import { SqliteSessionTransaction } from "#src/auth/infrastructure/index";
import { authorizeAccess, type TPermission } from "#src/authorization/index";
import { SqliteAuthorizationRepository } from "#src/authorization/infrastructure/index";
import type { IOrderAccess } from "#src/orders/application/interface/order-access.interface";
import type { IOrderRepository } from "#src/orders/application/interface/order-repository.interface";
import { SqliteOrderRepository } from "#src/orders/infrastructure/repository/sqlite-order.repository";
import { writeSqliteTransaction } from "#src/shared/database/index";
import type { Knex } from "knex";

export class SqliteOrderAccess implements IOrderAccess {
    private readonly database: Knex;
    private readonly sessions: Pick<SessionService, "validateAccess">;

    public constructor(database: Knex, sessions: Pick<SessionService, "validateAccess">) {
        this.database = database;
        this.sessions = sessions;
    }

    public run<T>(
        mode: "read" | "write",
        token: string,
        permission: TPermission,
        operation: (userId: string, orders: IOrderRepository) => Promise<T>,
    ) {
        const run = async (transaction: Knex.Transaction) => {
            const permissions = new SqliteAuthorizationRepository(transaction);
            const sessionLookup = new SqliteSessionTransaction(transaction);
            const access = await authorizeAccess(this.sessions, token, permission, permissions, sessionLookup);
            if (access.status !== "authorized") return access;

            return operation(access.identity.userId, new SqliteOrderRepository(transaction));
        };

        return mode === "write" ? writeSqliteTransaction(this.database, "orders", run) : this.database.transaction(run);
    }
}
