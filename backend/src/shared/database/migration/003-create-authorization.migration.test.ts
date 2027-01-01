import { assertDatabaseSchema, createDatabase, rollbackLatestMigrationBatch } from "#src/shared/database/index";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CreatedAt = "2026-01-02T03:04:05.006Z";
const User = {
    id: "00000000-0000-4000-8000-000000000001",
    username: "Buyer",
    username_key: "buyer",
    password_hash: "fixture",
    created_at: CreatedAt,
    updated_at: CreatedAt,
};

describe("Миграция SQLite 003", () => {
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;

    beforeEach(async () => {
        fixture = await createTemporaryDatabase();
    });

    afterEach(async () => {
        await fixture.dispose();
    });

    it("переносит существующий аккаунт и заказ из копии 002, сохраняя владельца и состав заказа", async () => {
        const { database } = fixture;
        await database.migrate.up({ name: "001-create-orders" });
        await database.migrate.up({ name: "002-create-accounts" });
        const order = {
            id: "order",
            user_id: User.id,
            request_id: "request",
            request_hash: "hash",
            catalog_version: "version",
            currency_id: "RUB",
            total_price_minor: 42_000,
            created_at: CreatedAt,
        };
        const item = {
            id: 1,
            order_id: order.id,
            position: 0,
            product_id: "product",
            variant_id: "pack",
            name: "Пачка",
            picture_url: null,
            unit_price_minor: 21_000,
            quantity: 2,
        };
        await database("users").insert(User);
        await database("orders").insert(order);
        await database("order_items").insert(item);
        const copy = await createTemporaryDatabase();

        try {
            await database.raw("VACUUM INTO ?", [copy.filename]);
            await copy.database.migrate.latest();
            await copy.database.migrate.latest();

            await expect(assertDatabaseSchema(copy.database)).resolves.toBeUndefined();
            expect(await copy.database("users").select()).toEqual([User]);
            expect(await copy.database("orders").select()).toEqual([order]);
            expect(await copy.database("order_items").select()).toEqual([item]);
            expect(
                await copy.database("user_roles").join("roles", "roles.id", "user_roles.role_id").pluck("code"),
            ).toEqual(["user"]);
            expect(await copy.database.raw<object[]>("PRAGMA foreign_key_check")).toEqual([]);
            expect(await database.schema.hasTable("roles")).toBe(false);

            await rollbackLatestMigrationBatch(copy.database);
            expect(await copy.database.schema.hasTable("roles")).toBe(false);
            expect(await copy.database("orders").select()).toEqual([order]);
            await copy.database.migrate.latest();
            const reopened = createDatabase(copy.filename);
            try {
                await expect(assertDatabaseSchema(reopened)).resolves.toBeUndefined();
                expect(await reopened("user_roles").pluck("user_id")).toEqual([User.id]);
                expect(await reopened("order_items").select()).toEqual([item]);
            } finally {
                await reopened.destroy();
            }
        } finally {
            await copy.dispose();
        }
    });

    it("ограничивает связи ролей внешними ключами и уникальными парами", async () => {
        const { database } = fixture;
        await database.migrate.latest();
        await database("users").insert(User);
        const userRole = await database("roles").where({ code: "user" }).first<{ id: number }>("id");
        const permission = await database("permissions").where({ code: "orders.create" }).first<{ id: number }>("id");
        if (!userRole || !permission) throw new Error("Missing required RBAC fixtures");
        const assignment = { user_id: User.id, role_id: userRole.id };
        await database("user_roles").insert(assignment);

        await expect(database("user_roles").insert(assignment)).rejects.toThrow(/UNIQUE/u);
        await expect(database("user_roles").insert({ ...assignment, role_id: -1 })).rejects.toThrow(/FOREIGN KEY/u);
        await expect(database("user_roles").insert({ ...assignment, user_id: randomUUID() })).rejects.toThrow(
            /FOREIGN KEY/u,
        );
        await expect(
            database("role_permissions").insert({ role_id: userRole.id, permission_id: permission.id }),
        ).rejects.toThrow(/UNIQUE/u);
        await expect(database("roles").where({ code: "user" }).delete()).rejects.toThrow(/FOREIGN KEY/u);
        await expect(database("roles").where({ code: "admin" }).delete()).rejects.toThrow(/FOREIGN KEY/u);
        expect(await database.raw<{ name: string }[]>("PRAGMA index_list(user_roles)")).toContainEqual(
            expect.objectContaining({ name: "user_roles_role_id_user_id" }),
        );
    });

    it("откатывает частично созданную схему при ошибке миграции", async () => {
        const { database } = fixture;
        await database.migrate.up({ name: "001-create-orders" });
        await database.migrate.up({ name: "002-create-accounts" });
        await database("users").insert(User);
        await database.raw("CREATE TABLE role_audit (fixture TEXT NOT NULL)");

        await expect(database.migrate.latest()).rejects.toThrow(/already exists/u);

        expect(await database.schema.hasTable("roles")).toBe(false);
        expect(await database.schema.hasTable("user_roles")).toBe(false);
        expect(await database("knex_migrations").orderBy("id").pluck("name")).toEqual([
            "001-create-orders",
            "002-create-accounts",
        ]);
        expect(await database("users").select()).toEqual([User]);
    });
});
