import { down as dropOrders, up as createOrders } from "#src/shared/database/migration/001-create-orders.migration";
import {
    down as dropAccounts,
    up as createAccounts,
} from "#src/shared/database/migration/002-create-accounts.migration";
import {
    down as dropAuthorization,
    up as createAuthorization,
} from "#src/shared/database/migration/003-create-authorization.migration";
import type { Knex } from "knex";

export const MIGRATIONS_TABLE = "knex_migrations";

export const LegacyOrdersMigration = { name: "001-create-orders", up: createOrders, down: dropOrders };

// Knex must see the same migration name from both the source tree and the build.
const Migrations = [
    LegacyOrdersMigration,
    { name: "002-create-accounts", up: createAccounts, down: dropAccounts },
    { name: "003-create-authorization", up: createAuthorization, down: dropAuthorization },
];

type TMigration = (typeof Migrations)[number];

export const MigrationNames = Migrations.map((migration) => migration.name);

export const DatabaseMigrationSource: Knex.MigrationSource<TMigration> = {
    getMigrations: () => Promise.resolve(Migrations),
    getMigrationName: (migration) => migration.name,
    getMigration: (migration) => Promise.resolve(migration),
};
