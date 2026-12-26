import { MIGRATIONS_TABLE, MigrationNames } from "#src/shared/database/config/database-migrations.config";
import type { Knex } from "knex";

export class DatabaseSchemaError extends Error {}

export async function rollbackLatestMigrationBatch(database: Knex): Promise<void> {
    // Knex rolls back individual migrations by default. Keep the whole batch atomic.
    await database.transaction((transaction) => transaction.migrate.rollback());
}

export async function assertDatabaseSchema(database: Knex): Promise<void> {
    if (await database.schema.hasTable(MIGRATIONS_TABLE)) {
        const applied = await database(MIGRATIONS_TABLE).orderBy("id").pluck<string[]>("name");
        if (
            applied.length === MigrationNames.length &&
            applied.every((name, index) => name === MigrationNames[index])
        ) {
            return;
        }
    }

    throw new DatabaseSchemaError("Unexpected SQLite schema version. Run db:migrate for the configured SQLITE_PATH.");
}
