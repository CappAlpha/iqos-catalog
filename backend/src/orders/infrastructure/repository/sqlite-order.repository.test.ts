import type { IStoredOrder } from "#src/orders/application/interface/order-repository.interface";
import { OrderStorageBusyError } from "#src/orders/application/type/order-storage-error.type";
import { createOrdersDatabase } from "#src/orders/infrastructure/config/orders-database.config";
import { SqliteOrderRepository } from "#src/orders/infrastructure/repository/sqlite-order.repository";
import type { Knex } from "knex";
import { mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const DATE = "2026-01-02T03:04:05.006Z";

function makeRecord(sequence: number): IStoredOrder {
    const suffix = String(sequence).padStart(12, "0");
    return {
        requestId: `00000000-0000-4000-8001-${suffix}`,
        requestHash: `hash-${sequence}`,
        catalogVersion: "c1_fixture",
        order: {
            id: `00000000-0000-4000-8000-${suffix}`,
            date: DATE,
            currencyId: "RUB",
            totalPriceMinor: 242_000,
            items: [
                {
                    productId: "BV004454",
                    variantId: "pack",
                    name: "Пачка",
                    pictureUrl: null,
                    unitPriceMinor: 21_000,
                    quantity: 2,
                },
                {
                    productId: "BV004454",
                    variantId: "block",
                    name: "Блок",
                    pictureUrl: "https://example.test/block.jpg",
                    unitPriceMinor: 200_000,
                    quantity: 1,
                },
            ],
        },
    };
}

function itemRow(orderId: string) {
    return {
        order_id: orderId,
        position: 2,
        product_id: "BV004454",
        variant_id: "other",
        name: "Товар",
        unit_price_minor: 0,
        quantity: 1,
    };
}

describe("Хранилище заказов SQLite", () => {
    let directory: string;
    let filename: string;
    let database: Knex;
    let repository: SqliteOrderRepository;

    beforeEach(async () => {
        directory = await mkdtemp(join(import.meta.dirname, "../../../../.sqlite-test-"));
        filename = join(directory, "orders.sqlite");
        database = createOrdersDatabase(filename);
        repository = new SqliteOrderRepository(database);
        await database.raw("PRAGMA journal_mode = WAL");
        await database.migrate.latest();
    });

    afterEach(async () => {
        await database.destroy();
        for (const file of await readdir(directory)) {
            if (["orders.sqlite", "orders.sqlite-shm", "orders.sqlite-wal", "orders.sqlite-journal"].includes(file)) {
                await unlink(join(directory, file));
            }
        }
        await rmdir(directory);
    });

    it("применяет миграцию один раз и воссоздаёт схему после отката", async () => {
        await database.migrate.latest();

        expect(await database("knex_migrations").pluck("name")).toEqual(["001-create-orders"]);
        expect(await database.schema.hasTable("orders")).toBe(true);
        expect(await database.schema.hasTable("order_items")).toBe(true);

        await repository.save(makeRecord(1));
        await database.migrate.rollback();

        expect(await database.schema.hasTable("orders")).toBe(false);
        expect(await database.schema.hasTable("order_items")).toBe(false);

        await database.migrate.latest();

        expect(await database("knex_migrations").pluck("name")).toEqual(["001-create-orders"]);
        expect(await repository.listPage(1, 10)).toEqual({ items: [], total: 0 });
    });

    it("сохраняет исторические цены и порядок позиций после открытия того же файла", async () => {
        const record = makeRecord(1);
        expect(await repository.save(record)).toEqual({ status: "created", order: record.order });

        await database.destroy();
        database = createOrdersDatabase(filename);
        repository = new SqliteOrderRepository(database);

        expect(await repository.findByRequestId(record.requestId)).toEqual(record);
        expect(await repository.findByRequestId(makeRecord(2).requestId)).toBeNull();
        expect(await repository.listPage(1, 10)).toEqual({ items: [record.order], total: 1 });
    });

    it("откатывает заказ и первую позицию при ошибке второй позиции", async () => {
        const record = makeRecord(1);
        const invalidItems = record.order.items.map((item, index) => ({ ...item, quantity: index === 1 ? 0 : 1 }));

        await expect(repository.save({ ...record, order: { ...record.order, items: invalidItems } })).rejects.toThrow();

        expect(await repository.findByRequestId(record.requestId)).toBeNull();
        expect(await database("order_items").select("id")).toEqual([]);
        expect(await repository.save(record)).toMatchObject({ status: "created" });
    });

    it("применяет внешний ключ и ограничения строки на каждом подключении", async () => {
        const record = makeRecord(1);
        await repository.save(record);
        const row = itemRow(record.order.id);
        const anotherConnection = createOrdersDatabase(filename);

        try {
            await expect(anotherConnection("order_items").insert(itemRow(makeRecord(2).order.id))).rejects.toThrow(
                /FOREIGN KEY constraint failed/u,
            );
            const invalidRows = [
                { position: -1 },
                { position: 0.5 },
                { position: 500 },
                { position: 0 },
                { variant_id: "pack" },
                { unit_price_minor: -1 },
                { unit_price_minor: 1.5 },
                { unit_price_minor: Number.MAX_SAFE_INTEGER + 1 },
                { quantity: 0 },
                { quantity: 1.5 },
                { quantity: 1_000 },
                { name: null },
            ];
            for (const overrides of invalidRows) {
                await expect(anotherConnection("order_items").insert({ ...row, ...overrides })).rejects.toThrow();
            }
            await anotherConnection("order_items").insert({
                ...row,
                position: 499,
                quantity: 999,
                unit_price_minor: Number.MAX_SAFE_INTEGER,
            });
        } finally {
            await anotherConnection.destroy();
        }
    });

    it("ограничивает валюту, дату и сумму заказа в SQLite", async () => {
        const order = makeRecord(1).order;
        await repository.save(makeRecord(1));
        for (const values of [
            { currency_id: "USD" },
            { created_at: "2026-01-02" },
            { created_at: "invalid" },
            { total_price_minor: -1 },
            { total_price_minor: 0.1 },
            { total_price_minor: Number.MAX_SAFE_INTEGER + 1 },
        ]) {
            await expect(database("orders").where({ id: order.id }).update(values)).rejects.toThrow();
        }

        expect((await repository.listPage(1, 10)).items).toEqual([order]);
    });

    it("при параллельных повторах возвращает сохранённый заказ и отличает смену хеша", async () => {
        const record = makeRecord(1);
        const duplicate = { ...record, order: makeRecord(2).order };

        const results = await Promise.all([repository.save(record), repository.save(duplicate)]);
        const [created] = results.filter((result) => result.status === "created");

        expect(created).toBeDefined();
        expect(results).toContainEqual({ ...created, status: "replayed" });
        expect(await repository.save({ ...duplicate, requestHash: "changed" })).toEqual({ status: "conflict" });
        expect(await repository.listPage(1, 10)).toEqual({ items: created ? [created.order] : [], total: 1 });
    });

    it("не принимает конфликт ID заказа за успешный повтор", async () => {
        const first = makeRecord(1);
        const second = makeRecord(2);
        await repository.save(first);

        await expect(repository.save({ ...second, order: first.order })).rejects.toThrow(/orders\.id/u);

        expect(await repository.findByRequestId(second.requestId)).toBeNull();
    });

    it("возвращает временную ошибку блокировки и принимает повтор с тем же ключом", async () => {
        const holder = createOrdersDatabase(filename);
        const record = makeRecord(1);

        try {
            await holder.transaction(async (transaction) => {
                await transaction.raw("UPDATE orders SET total_price_minor = total_price_minor");

                await expect(repository.save(record)).rejects.toBeInstanceOf(OrderStorageBusyError);
                expect(await repository.findByRequestId(record.requestId)).toBeNull();
            });
        } finally {
            await holder.destroy();
        }

        expect(await repository.save(record)).toEqual({ status: "created", order: record.order });
    });

    it("считает заказы один раз и сортирует страницы по дате и ID", async () => {
        const records = Array.from({ length: 47 }, (_, index) => makeRecord(index + 1));
        const newest = makeRecord(1);
        const newerDate = { ...newest, order: { ...newest.order, date: "2026-01-02T03:04:05.007Z" } };
        for (const record of [newerDate, ...records.slice(1)]) await repository.save(record);

        expect(await repository.listPage(1, 10)).toEqual({
            items: [
                newerDate.order,
                ...records
                    .slice(-9)
                    .reverse()
                    .map(({ order }) => order),
            ],
            total: 47,
        });
        expect(await repository.listPage(5, 10)).toEqual({
            items: records
                .slice(1, 8)
                .reverse()
                .map(({ order }) => order),
            total: 47,
        });
        expect(await repository.listPage(6, 10)).toEqual({ items: [], total: 47 });
        await expect(repository.listPage(Number.MAX_SAFE_INTEGER, 50)).rejects.toThrow(RangeError);

        const plan = await database.raw<{ detail: string }[]>(
            "EXPLAIN QUERY PLAN SELECT * FROM orders ORDER BY created_at DESC, id DESC LIMIT 10 OFFSET 10",
        );
        expect(plan.map(({ detail }) => detail)).toEqual([expect.stringContaining("orders_created_at_id")]);
    });
});
