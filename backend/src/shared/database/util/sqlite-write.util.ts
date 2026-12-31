import type { ISqliteConnection } from "#src/shared/database/config/database.config";
import { getSqliteError } from "#src/shared/database/util/sqlite-error.util";
import type { Knex } from "knex";
import { setTimeout as pause } from "node:timers/promises";

const WRITE_ATTEMPTS = 3;
const WRITE_RETRY_DELAY_MS = 25;

async function runSqliteTransaction<T>(
    database: Knex,
    operation: (transaction: Knex.Transaction) => Promise<T>,
): Promise<T> {
    if (database.isTransaction) return database.transaction(operation);

    const client = database.client as Knex.Client;
    // Knex completes its transaction object even when SQLite leaves the transaction open after COMMIT fails.
    const connection = (await client.acquireConnection()) as ISqliteConnection;
    try {
        return await database.transaction(operation, { connection });
    } catch (error) {
        try {
            if (connection.inTransaction) connection.exec("ROLLBACK");
        } catch {
            try {
                connection.close();
            } catch {
                client.logger.warn?.("Failed to close SQLite connection after rollback failure");
            }
        }
        throw error;
    } finally {
        await client.releaseConnection(connection);
    }
}

export async function writeSqliteTransaction<T>(
    database: Knex,
    table: string,
    operation: (transaction: Knex.Transaction) => Promise<T>,
): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        let hasWriteLock = false;
        try {
            return await runSqliteTransaction(database, async (transaction) => {
                // Acquire the SQLite writer lock before the first read, even across server processes.
                await transaction.raw("UPDATE ?? SET id = id WHERE 0", [table]);
                hasWriteLock = true;
                return operation(transaction);
            });
        } catch (error) {
            const code = getSqliteError(error)?.code;
            const isBusy = code === "SQLITE_BUSY" || code?.startsWith("SQLITE_BUSY_");
            if (hasWriteLock || !isBusy || attempt >= WRITE_ATTEMPTS) throw error;
        }

        await pause(WRITE_RETRY_DELAY_MS);
    }
}
