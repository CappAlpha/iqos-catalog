import { down, up } from "#src/orders/infrastructure/migration/001-create-orders.migration";
import type { Knex } from "knex";

// Knex must see the same migration name from both the source tree and the build.
const OrdersMigration = { name: "001-create-orders", up, down };

export const OrderMigrationSource: Knex.MigrationSource<typeof OrdersMigration> = {
    getMigrations: () => Promise.resolve([OrdersMigration]),
    getMigrationName: (migration) => migration.name,
    getMigration: (migration) => Promise.resolve(migration),
};
