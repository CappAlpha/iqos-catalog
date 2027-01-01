import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const LegacyOrder = {
    id: "legacy-order",
    request_id: "legacy-request",
    request_hash: "legacy-hash",
    catalog_version: "legacy-version",
    currency_id: "RUB",
    total_price_minor: 42_000,
    created_at: "2026-01-02T03:04:05.006Z",
};
const LegacyItem = {
    id: 1,
    order_id: LegacyOrder.id,
    position: 0,
    product_id: "BV004454",
    variant_id: "pack",
    name: "Пачка",
    picture_url: null,
    unit_price_minor: 21_000,
    quantity: 2,
};

function runDatabaseCli(command: "migrate" | "rollback", filename: string) {
    const args = ["--conditions=development", join(import.meta.dirname, "db.ts"), command];
    const result = spawnSync(process.execPath, args, {
        env: { SQLITE_PATH: filename },
        encoding: "utf8",
        timeout: 10_000,
        windowsHide: true,
    });
    if (result.error) throw result.error;
    return result;
}

describe("Откат миграции SQLite 001 через CLI", () => {
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;

    beforeEach(async () => {
        fixture = await createTemporaryDatabase();
        await fixture.database.migrate.up({ name: "001-create-orders" });
    });

    afterEach(async () => {
        await fixture.dispose();
    });

    it.each([
        { contents: "заказ с позицией", hasOrder: true, hasItem: true },
        { contents: "заказ без позиций", hasOrder: true, hasItem: false },
        { contents: "позицию без заказа", hasOrder: false, hasItem: true },
    ])("сохраняет $contents и журнал после отказа миграции 002", async ({ hasOrder, hasItem }) => {
        const { database, filename } = fixture;
        // A legacy database written without foreign-key enforcement can contain orphaned items.
        if (!hasOrder) await database.raw("PRAGMA foreign_keys = OFF");
        if (hasOrder) await database("orders").insert(LegacyOrder);
        if (hasItem) await database("order_items").insert(LegacyItem);
        const journal = await database("knex_migrations").select().orderBy("id");

        const migration = runDatabaseCli("migrate", filename);
        expect(migration.status, migration.stderr).toBe(1);
        expect(migration.stderr).toMatch(/Migration 002 requires empty legacy order tables/u);
        const rollback = runDatabaseCli("rollback", filename);

        expect(rollback.status, rollback.stdout + rollback.stderr).toBe(1);
        expect(rollback.stderr).toMatch(/Migration 001 can only be rolled back on an empty database/u);
        expect(await database("orders").select()).toEqual(hasOrder ? [LegacyOrder] : []);
        expect(await database("order_items").select()).toEqual(hasItem ? [LegacyItem] : []);
        expect(await database("knex_migrations").select().orderBy("id")).toEqual(journal);
        expect(await database.schema.hasTable("users")).toBe(false);
    });

    it("удаляет схему и запись миграции, когда обе таблицы пусты", async () => {
        const { database, filename } = fixture;

        const rollback = runDatabaseCli("rollback", filename);

        expect(rollback.status, rollback.stderr).toBe(0);
        expect(await database.schema.hasTable("orders")).toBe(false);
        expect(await database.schema.hasTable("order_items")).toBe(false);
        expect(await database("knex_migrations").select()).toEqual([]);
    });
});
