import { assertDatabaseSchema, rollbackLatestMigrationBatch } from "#src/shared/database/index";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CreatedAt = "2026-01-02T03:04:05.006Z";
const ExpiresAt = "2026-01-03T03:04:05.006Z";
const User = {
    id: "00000000-0000-4000-8000-000000000001",
    username: "Buyer",
    username_key: "buyer",
    password_hash: "fixture",
    created_at: CreatedAt,
    updated_at: CreatedAt,
};
const Session = {
    id: "00000000-0000-4000-8000-000000000002",
    user_id: User.id,
    channel: "web",
    created_at: CreatedAt,
    last_refreshed_at: CreatedAt,
    idle_expires_at: ExpiresAt,
    absolute_expires_at: ExpiresAt,
};
const Token = {
    id: "00000000-0000-4000-8000-000000000003",
    session_id: Session.id,
    token_hash: "fixture-hash",
    issued_at: CreatedAt,
    expires_at: ExpiresAt,
};
const LegacyOrder = {
    id: "legacy-order",
    request_id: "legacy-request",
    request_hash: "legacy-hash",
    catalog_version: "legacy-version",
    currency_id: "RUB",
    total_price_minor: 42_000,
    created_at: CreatedAt,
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

describe("Миграция SQLite 002", () => {
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;

    beforeEach(async () => {
        fixture = await createTemporaryDatabase();
    });

    afterEach(async () => {
        await fixture?.dispose();
    });

    it("применяет всю цепочку один раз и повторно создаёт схему после пустого отката", async () => {
        const { database } = fixture;
        await database.migrate.latest();
        await database.migrate.latest();

        await expect(assertDatabaseSchema(database)).resolves.toBeUndefined();
        expect(await database("knex_migrations").pluck("name")).toEqual([
            "001-create-orders",
            "002-create-accounts",
            "003-create-authorization",
        ]);
        expect(await database.raw<object[]>("PRAGMA foreign_key_check")).toEqual([]);

        await rollbackLatestMigrationBatch(database);
        for (const table of ["users", "sessions", "refresh_tokens", "orders", "order_items"]) {
            expect(await database.schema.hasTable(table)).toBe(false);
        }

        await database.migrate.latest();
        await expect(assertDatabaseSchema(database)).resolves.toBeUndefined();
    });

    it("обновляет пустую 001 и возвращает точную старую схему при откате 002", async () => {
        const { database } = fixture;
        await database.migrate.up({ name: "001-create-orders" });
        const original = await database("sqlite_schema").select("name", "sql").orderBy("name");

        await database.migrate.latest();
        expect(await database.schema.hasColumn("orders", "user_id")).toBe(true);
        await rollbackLatestMigrationBatch(database);

        expect(await database("sqlite_schema").select("name", "sql").orderBy("name")).toEqual(original);
        expect(await database("knex_migrations").pluck("name")).toEqual(["001-create-orders"]);
        await expect(assertDatabaseSchema(database)).rejects.toThrow(/schema version/u);
    });

    it("сохраняет обе таблицы в заполненной копии 001 и применяет цепочку в новом файле", async () => {
        const { database } = fixture;
        const backup = await createTemporaryDatabase();
        const replacement = await createTemporaryDatabase();

        try {
            await database.raw("PRAGMA journal_mode = WAL");
            await database.migrate.up({ name: "001-create-orders" });
            await database("orders").insert(LegacyOrder);
            await database("order_items").insert(LegacyItem);
            await database.raw("VACUUM INTO ?", [backup.filename]);

            await expect(backup.database.migrate.latest()).rejects.toThrow(/empty legacy order tables/u);
            expect(await backup.database.schema.hasTable("users")).toBe(false);
            expect(await backup.database("knex_migrations").pluck("name")).toEqual(["001-create-orders"]);
            expect(await backup.database("orders").select()).toEqual([LegacyOrder]);
            expect(await backup.database("order_items").select()).toEqual([LegacyItem]);

            await replacement.database.migrate.latest();
            await expect(assertDatabaseSchema(replacement.database)).resolves.toBeUndefined();
            expect(await replacement.database("orders").select("id")).toEqual([]);
        } finally {
            await replacement.dispose();
            await backup.dispose();
        }
    });

    it("откатывает изменения схемы при сбое после создания первых таблиц", async () => {
        const { database } = fixture;
        await database.migrate.up({ name: "001-create-orders" });
        await database.raw("CREATE TABLE refresh_tokens (id TEXT NOT NULL)");

        await expect(database.migrate.latest()).rejects.toThrow(/already exists/u);

        expect(await database.schema.hasTable("users")).toBe(false);
        expect(await database.schema.hasTable("sessions")).toBe(false);
        expect(await database.schema.hasColumn("orders", "user_id")).toBe(false);
        expect(await database("knex_migrations").pluck("name")).toEqual(["001-create-orders"]);
    });

    it("запрещает заказ без владельца и откат при наличии аккаунта и заказа", async () => {
        const { database } = fixture;
        await database.migrate.latest();

        await expect(database("orders").insert(LegacyOrder)).rejects.toThrow(/NOT NULL.*orders\.user_id/u);
        await expect(database("orders").insert({ ...LegacyOrder, user_id: User.id })).rejects.toThrow(/FOREIGN KEY/u);
        await database("users").insert(User);
        await expect(rollbackLatestMigrationBatch(database)).rejects.toThrow(/rolled back on an empty database/u);
        await database("orders").insert({ ...LegacyOrder, user_id: User.id });
        await expect(rollbackLatestMigrationBatch(database)).rejects.toThrow(/rolled back on an empty database/u);

        await expect(assertDatabaseSchema(database)).resolves.toBeUndefined();
        expect(await database("orders").pluck("user_id")).toEqual([User.id]);
        expect(await database("users").pluck("id")).toEqual([User.id]);
        expect(await database.schema.hasTable("user_roles")).toBe(true);
    });

    it("ограничивает канал, сроки, внешние ключи и число неиспользованных поколений", async () => {
        const { database } = fixture;
        await database.migrate.latest();

        await expect(database("sessions").insert(Session)).rejects.toThrow(/FOREIGN KEY/u);
        await expect(database("refresh_tokens").insert(Token)).rejects.toThrow(/FOREIGN KEY/u);
        await database("users").insert(User);
        for (const invalid of [
            { channel: "unknown" },
            { idle_expires_at: "2026-01-04T03:04:05.006Z" },
            { created_at: "2026-01-02T03:04:05Z" },
            { revoked_at: ExpiresAt },
        ]) {
            await expect(database("sessions").insert({ ...Session, ...invalid })).rejects.toThrow(/CHECK/u);
        }
        await database("sessions").insert(Session);
        await database("refresh_tokens").insert(Token);
        const successor = { ...Token, id: "00000000-0000-4000-8000-000000000004", token_hash: "next-fixture-hash" };
        await expect(database("refresh_tokens").insert(successor)).rejects.toThrow(/refresh_tokens.session_id/u);
        await database("refresh_tokens").where({ id: Token.id }).update({ used_at: ExpiresAt });
        await expect(database("refresh_tokens").insert({ ...successor, token_hash: Token.token_hash })).rejects.toThrow(
            /refresh_tokens.token_hash/u,
        );
        await database("refresh_tokens").insert(successor);

        await database("orders").insert({ ...LegacyOrder, user_id: User.id });
        await database("sessions").where({ id: Session.id }).delete();
        expect(await database("refresh_tokens").select("id")).toEqual([]);
        expect(await database("orders").pluck("user_id")).toEqual([User.id]);
        expect(await database.raw<{ name: string }[]>("PRAGMA index_list(sessions)")).toContainEqual(
            expect.objectContaining({ name: "sessions_user_id" }),
        );
        expect(await database.raw<{ name: string }[]>("PRAGMA index_list(refresh_tokens)")).toContainEqual(
            expect.objectContaining({ name: "refresh_tokens_session_id" }),
        );
        expect(await database.raw<object[]>("PRAGMA foreign_key_check")).toEqual([]);
    });
});
