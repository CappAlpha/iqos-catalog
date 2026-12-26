import { getSqliteError } from "#src/shared/database/util/sqlite-error.util";
import type { Knex } from "knex";
import { setTimeout as pause } from "node:timers/promises";

const WRITE_ATTEMPTS = 3;
const WRITE_RETRY_DELAY_MS = 25;

export async function writeSqliteTransaction<T>(
    database: Knex,
    table: string,
    operation: (transaction: Knex.Transaction) => Promise<T>,
): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        let hasWriteLock = false;
        try {
            return await database.transaction(async (transaction) => {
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
