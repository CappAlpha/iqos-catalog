import {
    down as dropLegacyOrders,
    up as createLegacyOrders,
} from "#src/shared/database/migration/001-create-orders.migration";
import type { Knex } from "knex";

function utcTimestamp(column: string): string {
    return `strftime('%Y-%m-%dT%H:%M:%fZ', ${column}) IS ${column}`;
}

function uuidPrimaryKey(): string {
    return `id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36 AND id = lower(id)
        AND substr(id, 9, 1) = '-' AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-' AND substr(id, 24, 1) = '-'
        AND length(replace(id, '-', '')) = 32 AND replace(id, '-', '') NOT GLOB '*[^0-9a-f]*'
    )`;
}

async function assertEmpty(database: Knex, tables: string[], message: string): Promise<void> {
    for (const table of tables) {
        if (await database(table).select(database.raw("1")).first()) throw new Error(message);
    }
}

export async function up(database: Knex): Promise<void> {
    // Knex runs this migration and its history write in the same transaction.
    await assertEmpty(
        database,
        ["orders", "order_items"],
        "Migration 002 requires empty legacy order tables. Preserve this file and set SQLITE_PATH to a new database.",
    );

    await database.raw(`
        CREATE TABLE users (
            ${uuidPrimaryKey()},
            username TEXT NOT NULL CHECK (length(username) BETWEEN 3 AND 32 AND username NOT GLOB '*[^A-Za-z0-9_.-]*'),
            username_key TEXT NOT NULL UNIQUE CHECK (username_key = lower(username)),
            password_hash TEXT NOT NULL CHECK (length(password_hash) > 0),
            created_at TEXT NOT NULL CHECK (${utcTimestamp("created_at")}),
            updated_at TEXT NOT NULL CHECK (${utcTimestamp("updated_at")})
        ) STRICT
    `);
    await database.raw(`
        CREATE TABLE sessions (
            ${uuidPrimaryKey()},
            user_id TEXT NOT NULL REFERENCES users (id),
            channel TEXT NOT NULL CHECK (channel IN ('web', 'native')),
            created_at TEXT NOT NULL CHECK (${utcTimestamp("created_at")}),
            last_refreshed_at TEXT NOT NULL CHECK (${utcTimestamp("last_refreshed_at")}),
            idle_expires_at TEXT NOT NULL CHECK (${utcTimestamp("idle_expires_at")}),
            absolute_expires_at TEXT NOT NULL CHECK (${utcTimestamp("absolute_expires_at")}),
            revoked_at TEXT CHECK (${utcTimestamp("revoked_at")}),
            revoke_reason TEXT,
            CHECK (created_at <= last_refreshed_at AND last_refreshed_at < idle_expires_at),
            CHECK (idle_expires_at <= absolute_expires_at),
            CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
        ) STRICT
    `);
    await database.raw("CREATE INDEX sessions_user_id ON sessions (user_id)");
    await database.raw(`
        CREATE TABLE refresh_tokens (
            ${uuidPrimaryKey()},
            session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            issued_at TEXT NOT NULL CHECK (${utcTimestamp("issued_at")}),
            expires_at TEXT NOT NULL CHECK (${utcTimestamp("expires_at")}),
            used_at TEXT CHECK (${utcTimestamp("used_at")}),
            CHECK (issued_at < expires_at)
        ) STRICT
    `);
    await database.raw("CREATE INDEX refresh_tokens_session_id ON refresh_tokens (session_id)");
    await database.raw(`
        CREATE UNIQUE INDEX refresh_tokens_unused_session ON refresh_tokens (session_id) WHERE used_at IS NULL
    `);

    await dropLegacyOrders(database);
    await database.raw(`
        CREATE TABLE orders (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL REFERENCES users (id),
            request_id TEXT NOT NULL,
            request_hash TEXT NOT NULL,
            catalog_version TEXT NOT NULL,
            currency_id TEXT NOT NULL CHECK (currency_id = 'RUB'),
            total_price_minor INTEGER NOT NULL CHECK (total_price_minor BETWEEN 0 AND 9007199254740991),
            created_at TEXT NOT NULL CHECK (${utcTimestamp("created_at")}),
            UNIQUE (user_id, request_id)
        ) STRICT
    `);
    await database.raw("CREATE INDEX orders_user_id_created_at_id ON orders (user_id, created_at DESC, id DESC)");
    await database.raw(`
        CREATE TABLE order_items (
            id INTEGER PRIMARY KEY,
            order_id TEXT NOT NULL REFERENCES orders (id),
            position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 499),
            product_id TEXT NOT NULL,
            variant_id TEXT NOT NULL,
            name TEXT NOT NULL,
            picture_url TEXT,
            unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor BETWEEN 0 AND 9007199254740991),
            quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999),
            UNIQUE (order_id, variant_id),
            UNIQUE (order_id, position)
        ) STRICT
    `);
    await assertForeignKeys(database);
}

async function assertForeignKeys(database: Knex): Promise<void> {
    const violations = await database.raw<object[]>("PRAGMA foreign_key_check");
    if (violations.length > 0) throw new Error("SQLite foreign key check failed");
}

export async function down(database: Knex): Promise<void> {
    await assertEmpty(
        database,
        ["order_items", "orders", "refresh_tokens", "sessions", "users"],
        "Migration 002 can only be rolled back on an empty database",
    );

    await database.schema.dropTable("order_items");
    await database.schema.dropTable("orders");
    await database.schema.dropTable("refresh_tokens");
    await database.schema.dropTable("sessions");
    await database.schema.dropTable("users");
    await createLegacyOrders(database);
    await assertForeignKeys(database);
}
