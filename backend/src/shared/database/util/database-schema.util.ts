import { MIGRATIONS_TABLE, MigrationNames } from "#src/shared/database/config/database-migrations.config";
import type { Knex } from "knex";

export class DatabaseSchemaError extends Error {}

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
