import { DatabaseMigrationSource, MIGRATIONS_TABLE } from "#src/shared/database/config/database-migrations.config";
import knex from "knex";
import type { Knex } from "knex";

const BUSY_TIMEOUT_MS = 250;

interface ISqliteConnection {
    pragma(source: string, options?: { simple: boolean }): unknown;
}

export function createDatabase(filename: string): Knex {
    return knex({
        client: "better-sqlite3",
        connection: { filename },
        useNullAsDefault: true,
        acquireConnectionTimeout: 2_000,
        migrations: { migrationSource: DatabaseMigrationSource, tableName: MIGRATIONS_TABLE },
        pool: {
            min: 0,
            max: 1,
            afterCreate(
                connection: ISqliteConnection,
                done: (error: Error | null, connection: ISqliteConnection) => void,
            ) {
                try {
                    connection.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
                    connection.pragma("foreign_keys = ON");
                    if (connection.pragma("foreign_keys", { simple: true }) !== 1) {
                        throw new Error("Failed to enable SQLite foreign keys");
                    }
                } catch (error) {
                    done(
                        error instanceof Error ? error : new Error("Failed to configure SQLite", { cause: error }),
                        connection,
                    );
                    return;
                }

                done(null, connection);
            },
        },
    });
}
