import type { Knex } from "knex";

export async function up(database: Knex): Promise<void> {
    await database.raw(`
        CREATE TABLE orders (
            id TEXT PRIMARY KEY NOT NULL,
            request_id TEXT NOT NULL UNIQUE,
            request_hash TEXT NOT NULL,
            catalog_version TEXT NOT NULL,
            currency_id TEXT NOT NULL CHECK (currency_id = 'RUB'),
            total_price_minor INTEGER NOT NULL CHECK (total_price_minor BETWEEN 0 AND 9007199254740991),
            created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at)
        ) STRICT
    `);
    await database.raw(`CREATE INDEX orders_created_at_id ON orders (created_at DESC, id DESC)`);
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
}

export async function down(database: Knex): Promise<void> {
    await database.schema.dropTable("order_items");
    await database.schema.dropTable("orders");
}
