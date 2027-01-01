import { buildApp } from "#src/app";
import { bootstrapAdmin } from "#src/authorization/index";
import { SqliteAuthorizationRepository } from "#src/authorization/infrastructure/index";
import type { ICatalogSnapshot, IProduct } from "#src/catalog/index";
import { createAuthEnv } from "#src/config/testing/auth-env.fixture";
import type { IOrder } from "#src/orders/domain/type/order.type";
import type { ICreateOrderRequest } from "#src/orders/domain/util/order-request.util";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import type { InjectOptions, LightMyRequestResponse } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const OrdersUrl = "/api/orders";
const ProductId = "BV004454";
const Password = "Проверка заказов 8Jx%";
const WebOrigin = "https://client.example";

interface ILogin {
    user: { id: string };
    accessToken: string;
}

interface IHistory {
    items: IOrder[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
}

function expectError(response: LightMyRequestResponse, status: number, code: string) {
    expect(response.statusCode).toBe(status);
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = response.json<{ error: { code: string; traceId: string; message: string } }>();
    expect(body.error.code).toBe(code);
    expect(body.error.traceId).toMatch(/^[\da-f-]{36}$/u);
    expect(typeof body.error.message).toBe("string");
    return body;
}

function bearer(accessToken: string) {
    return accessToken ? { authorization: `Bearer ${accessToken}` } : {};
}

describe("API оформления и личной истории заказов", () => {
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;
    let built: Awaited<ReturnType<typeof buildApp>>;
    let feedFile: string;
    let env: NodeJS.ProcessEnv;

    async function setFeed(packPrice = "210", available = true) {
        await writeFile(
            feedFile,
            `<yml_catalog><shop><categories/><offers>
                <offer id="${ProductId}" available="${available}">
                    <name>Пачка</name><price>${packPrice}</price><currencyId>RUB</currencyId>
                </offer>
                <offer id="${ProductId}">
                    <name>Блок</name><price>2000</price><currencyId>RUB</currencyId>
                    <picture>https://example.test/block.jpg</picture>
                </offer>
            </offers></shop></yml_catalog>`,
            "utf8",
        );
    }

    beforeEach(async () => {
        fixture = await createTemporaryDatabase();
        await fixture.database.migrate.latest();
        await fixture.database.raw("PRAGMA journal_mode = WAL");
        feedFile = join(dirname(fixture.filename), "catalog.xml");
        await setFeed();
        env = {
            ...createAuthEnv(),
            CATALOG_MODE: "local",
            FEED_FILE: feedFile,
            LOG_LEVEL: "silent",
            SQLITE_PATH: fixture.filename,
            AUTH_WEB_ORIGINS: WebOrigin,
            AUTH_TRUST_LOOPBACK_PROXY: "true",
        };
        built = await buildApp(env);
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await built?.app.close();
        if (feedFile) await unlink(feedFile);
        await fixture?.dispose();
    });

    async function authenticate(username: string, action: "register" | "login" = "register", channel = "native") {
        const usesWeb = channel === "web";
        const response = await built.app.inject({
            method: "POST",
            url: `/api/auth/${usesWeb ? "" : "native/"}${action}`,
            headers: usesWeb
                ? { origin: WebOrigin, "x-catalog-csrf": "1", "x-forwarded-proto": "https" }
                : { "x-forwarded-proto": "https" },
            payload: { username, password: Password },
        });
        expect(response.statusCode).toBe(action === "register" ? 201 : 200);
        return response.json<ILogin>();
    }

    async function fromCatalog(): Promise<ICreateOrderRequest> {
        const response = await built.app.inject("/api/catalog?sort=priceAsc");
        expect(response.statusCode).toBe(200);
        const { groups, catalogVersion } = response.json<{
            groups: { variants: IProduct[] }[];
            catalogVersion: string;
        }>();
        const products = groups.flatMap(({ variants }) => variants);
        return {
            requestId: randomUUID(),
            catalogVersion,
            items: products.map(({ variantId, name }) => ({ variantId, quantity: name === "Пачка" ? 2 : 1 })),
        };
    }

    function checkout(token: string, payload: NonNullable<InjectOptions["payload"]>, url = OrdersUrl) {
        return built.app.inject({ method: "POST", url, headers: bearer(token), payload });
    }

    function history(token: string, query = "") {
        return built.app.inject({ url: OrdersUrl + query, headers: bearer(token) });
    }

    function logoutAll(token: string) {
        return built.app.inject({
            method: "POST",
            url: "/api/auth/logout-all",
            headers: { ...bearer(token), "x-forwarded-proto": "https" },
            payload: {},
        });
    }

    it("сохраняет две разновидности товара и возвращает прежний результат после потери ответа и нового входа", async () => {
        const buyer = await authenticate("buyer");
        const body = await fromCatalog();
        const requestId = body.requestId.toUpperCase();
        const created = await checkout(buyer.accessToken, { ...body, requestId });
        expect(created.statusCode).toBe(201);
        expect(created.headers["cache-control"]).toBe("no-store");
        const order = created.json<IOrder>();
        expect(order.id).toMatch(/^[\da-f-]{36}$/u);
        expect(new Date(order.date).toISOString()).toBe(order.date);
        expect(order).toEqual({
            id: order.id,
            date: order.date,
            currencyId: "RUB",
            totalPriceMinor: 242_000,
            items: [
                { ...body.items[0], productId: ProductId, name: "Пачка", unitPriceMinor: 21_000, pictureUrl: null },
                {
                    ...body.items[1],
                    productId: ProductId,
                    name: "Блок",
                    unitPriceMinor: 200_000,
                    pictureUrl: "https://example.test/block.jpg",
                },
            ],
        });
        expect(order.id).not.toBe(body.requestId);
        const sorted = body.items.map(({ variantId }) => variantId).sort();
        const sortedPairs = sorted.map((id) => [id, body.items.find(({ variantId }) => variantId === id)?.quantity]);
        const expectedHash = createHash("sha256")
            .update(JSON.stringify([body.catalogVersion, sortedPairs]))
            .digest("hex");
        expect(await fixture.database("orders").select("user_id", "request_id", "request_hash")).toEqual([
            { user_id: buyer.user.id, request_id: body.requestId, request_hash: expectedHash },
        ]);

        const loggedOut = await logoutAll(buyer.accessToken);
        expect(loggedOut.statusCode).toBe(204);
        expectError(await checkout(buyer.accessToken, body), 401, "SESSION_INVALID");
        const web = await authenticate("buyer", "login", "web");
        const unavailable = vi.spyOn(built.catalog, "getForCheckout").mockResolvedValue(null);
        const replay = await checkout(web.accessToken, { ...body, items: [...body.items].reverse() });
        expect(replay.statusCode).toBe(200);
        expect(replay.headers["cache-control"]).toBe("no-store");
        expect(replay.json<IOrder>()).toEqual(order);
        expect((await history(web.accessToken)).json<IHistory>().items).toEqual([order]);
        expectError(
            await checkout(web.accessToken, { ...body, catalogVersion: "changed" }),
            409,
            "REQUEST_ID_CONFLICT",
        );
        expect(unavailable).not.toHaveBeenCalled();
    });

    it("проверяет доступ до чтения заказов и игнорирует заголовки с владельцем или ролью", async () => {
        const buyer = await authenticate("buyer");
        await fixture.database("user_roles").where({ user_id: buyer.user.id }).delete();
        const body = await fromCatalog();
        const catalog = vi.spyOn(built.catalog, "getForCheckout");
        const queries: string[] = [];
        built.database.on("query", ({ sql }: { sql: string }) => queries.push(sql));

        expectError(await checkout("", body), 401, "AUTH_REQUIRED");
        expectError(await history(""), 401, "AUTH_REQUIRED");
        expectError(await checkout(buyer.accessToken, body), 403, "PERMISSION_DENIED");
        expectError(await history(buyer.accessToken), 403, "PERMISSION_DENIED");
        const forged = await built.app.inject({
            method: "POST",
            url: OrdersUrl,
            headers: { "x-user-id": buyer.user.id, "x-role": "admin", cookie: "__Host-iqos_refresh=ignored" },
            payload: body,
        });
        expectError(forged, 401, "AUTH_REQUIRED");
        expect(catalog).not.toHaveBeenCalled();
        expect(queries.filter((sql) => /\b(?:orders|order_items)\b/u.test(sql))).toEqual([]);
    });

    it("отклоняет подмену владельца, цены, дубликаты вариантов и некорректные лимиты", async () => {
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();
        const [item] = body.items;
        if (!item) throw new Error("Missing test product");
        const catalog = vi.spyOn(built.catalog, "getForCheckout");
        const invalidBodies = [
            { ...body, userId: randomUUID() },
            { ...body, customerId: randomUUID() },
            { ...body, totalPriceMinor: 1 },
            { ...body, requestId: "not-a-uuid" },
            { ...body, catalogVersion: "" },
            { ...body, items: [] },
            { ...body, items: [{ ...item, unitPriceMinor: 1 }] },
            { ...body, items: [{ ...item, quantity: "2" }] },
            { ...body, items: [{ ...item, quantity: 0 }] },
            { ...body, items: [{ ...item, quantity: 1.5 }] },
            { ...body, items: [{ ...item, quantity: 1_000 }] },
            { ...body, items: [item, { ...item, quantity: 1 }] },
            { ...body, items: Array.from({ length: 501 }, (_, i) => ({ ...item, variantId: String(i) })) },
        ];
        for (const payload of invalidBodies) {
            expectError(await checkout(accessToken, payload), 400, "VALIDATION_ERROR");
        }
        expectError(await checkout(accessToken, body, `${OrdersUrl}?userId=${randomUUID()}`), 400, "VALIDATION_ERROR");
        expectError(
            await built.app.inject({
                url: OrdersUrl,
                headers: bearer(accessToken),
                payload: { userId: randomUUID() },
            }),
            400,
            "VALIDATION_ERROR",
        );
        expectError(
            await checkout(accessToken, { ...body, catalogVersion: "x".repeat(128 * 1024) }),
            413,
            "PAYLOAD_TOO_LARGE",
        );
        for (const query of [
            "?userId=other",
            "?customerId=other",
            "?page=0",
            "?page=-1",
            "?page=1.5",
            "?page=1e2",
            "?page=1%0A",
            "?page=1&page=2",
            "?limit=1&limit=1",
            "?limit=0",
            "?limit=51",
            "?page=9007199254740992&limit=1",
            "?page=9007199254740991&limit=50",
        ]) {
            expectError(await history(accessToken, query), 400, "VALIDATION_ERROR");
        }
        expect(catalog).not.toHaveBeenCalled();
    });

    it("обнаруживает смену цены, недоступные и отсутствующие позиции до записи", async () => {
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();
        const pack = body.items[0]?.variantId;
        await setFeed("250", false);

        const rejected = expectError(
            await checkout(accessToken, {
                ...body,
                items: [...body.items, { variantId: "missing", quantity: 1 }],
            }),
            409,
            "ITEM_UNAVAILABLE",
        );
        expect(rejected).toHaveProperty("error.details.variantIds", [pack, "missing"]);
        expect(await fixture.database("orders").pluck("id")).toEqual([]);
        expect(await fixture.database("order_items").pluck("id")).toEqual([]);

        await setFeed("250");
        expectError(await checkout(accessToken, body), 409, "CATALOG_CHANGED");
        const updated = await fromCatalog();
        const created = await checkout(accessToken, updated);
        expect(created.statusCode).toBe(201);
        expect(created.json<IOrder>().totalPriceMinor).toBe(250_000);
    });

    it("различает отказ фида и аварийный резерв и сохраняет независимость истории", async () => {
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();
        const snapshot = await built.catalog.getCatalog();
        if (!snapshot) throw new Error("Missing test catalog");
        const checkoutCatalog = vi
            .spyOn(built.catalog, "getForCheckout")
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
                ...snapshot,
                response: { ...snapshot.response, source: "reserve", canCheckout: false },
            });

        expectError(await checkout(accessToken, body), 503, "CATALOG_UNAVAILABLE");
        expectError(await checkout(accessToken, body), 503, "CHECKOUT_UNAVAILABLE");
        expect((await history(accessToken)).json<IHistory>()).toEqual({
            items: [],
            pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
        });
        expect(checkoutCatalog).toHaveBeenCalledTimes(2);
    });

    it.each(["revoke", "remove-permission"] as const)("повторно проверяет доступ после XML при %s", async (change) => {
        const { accessToken, user } = await authenticate("buyer");
        const body = await fromCatalog();
        const snapshot = await built.catalog.getCatalog();
        const feedStarted = Promise.withResolvers<void>();
        const pendingFeed = Promise.withResolvers<ICatalogSnapshot | null>();
        vi.spyOn(built.catalog, "getForCheckout").mockImplementation(() => {
            feedStarted.resolve();
            return pendingFeed.promise;
        });

        const pending = checkout(accessToken, body).then((response) => response);
        await feedStarted.promise;
        try {
            if (change === "revoke") {
                const logout = await logoutAll(accessToken);
                expect(logout.statusCode).toBe(204);
            } else {
                await fixture.database("user_roles").where({ user_id: user.id }).delete();
            }
        } finally {
            pendingFeed.resolve(snapshot);
        }

        const response = await pending;
        if (change === "revoke") expectError(response, 401, "SESSION_INVALID");
        else expectError(response, 403, "PERMISSION_DENIED");
        expect(await fixture.database("orders").pluck("id")).toEqual([]);
    });

    it("прерывает создание, если JWT истёк во время ожидания каталога", async () => {
        let currentTime = Date.now();
        vi.spyOn(Date, "now").mockImplementation(() => currentTime);
        await built.app.close();
        built = await buildApp({ ...env, AUTH_ACCESS_TTL_SECONDS: "10" });
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();
        const snapshot = await built.catalog.getCatalog();
        vi.spyOn(built.catalog, "getForCheckout").mockImplementation(() => {
            currentTime += 10_000;
            return Promise.resolve(snapshot);
        });

        expectError(await checkout(accessToken, body), 401, "ACCESS_EXPIRED");
        expect(await fixture.database("orders").pluck("id")).toEqual([]);
    });

    it("возвращает 503 при блокировке SQLite и принимает повтор после освобождения", async () => {
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();

        await fixture.database.transaction(async (lock) => {
            await lock.raw("UPDATE orders SET id = id WHERE 0");
            expectError(await checkout(accessToken, body), 503, "DATABASE_UNAVAILABLE");
        });
        expect((await checkout(accessToken, body)).statusCode).toBe(201);
        expect((await history(accessToken)).json<IHistory>().pagination.total).toBe(1);
    });

    it("находит заказ из второго экземпляра API, даже если фид первого отказал", async () => {
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();
        const other = await buildApp(env);
        const feedStarted = Promise.withResolvers<void>();
        const pendingFeed = Promise.withResolvers<null>();
        vi.spyOn(built.catalog, "getForCheckout").mockImplementation(() => {
            feedStarted.resolve();
            return pendingFeed.promise;
        });

        const pending = checkout(accessToken, body).then((response) => response);
        try {
            await feedStarted.promise;
            const created = await other.app.inject({
                method: "POST",
                url: OrdersUrl,
                headers: bearer(accessToken),
                payload: body,
            });
            expect(created.statusCode).toBe(201);
            pendingFeed.resolve(null);
            const replay = await pending;
            expect(replay.statusCode).toBe(200);
            expect(replay.body).toBe(created.body);
        } finally {
            pendingFeed.resolve(null);
            await other.app.close();
        }
    });

    it.each([true, false])("после 503 повторяет исходный UUID, первый заказ записан: %s", async (isSaved) => {
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();
        const snapshot = await built.catalog.getCatalog();
        const other = await buildApp(env);
        const feedStarted = Promise.withResolvers<void>();
        const feed = Promise.withResolvers<ICatalogSnapshot | null>();
        vi.spyOn(built.catalog, "getForCheckout").mockImplementationOnce(() => {
            feedStarted.resolve();
            return feed.promise;
        });
        vi.spyOn(other.catalog, "getForCheckout").mockResolvedValueOnce(null);
        const retry = () =>
            other.app.inject({
                method: "POST",
                url: OrdersUrl,
                headers: bearer(accessToken),
                payload: body,
            });

        const original = checkout(accessToken, body).then((response) => response);
        try {
            await feedStarted.promise;
            expectError(await retry(), 503, "CATALOG_UNAVAILABLE");
            expect(await fixture.database("orders").pluck("id")).toEqual([]);
            feed.resolve(isSaved ? snapshot : null);
            const first = await original;

            const result = await retry();
            expect(first.statusCode).toBe(isSaved ? 201 : 503);
            expect(result.statusCode).toBe(isSaved ? 200 : 201);
            if (isSaved) expect(result.body).toBe(first.body);
            expect(await fixture.database("orders").select("id", "request_id")).toEqual([
                { id: result.json<IOrder>().id, request_id: body.requestId },
            ]);
        } finally {
            feed.resolve(null);
            await original;
            await other.app.close();
        }
    });

    it("при параллельной отправке возвращает один заказ и отличает смену состава", async () => {
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();
        const [first, second] = await Promise.all([checkout(accessToken, body), checkout(accessToken, body)]);
        expect([first.statusCode, second.statusCode].sort()).toEqual([200, 201]);
        expect(first.body).toBe(second.body);
        const changed = { ...body, items: body.items.map((item) => ({ ...item, quantity: item.quantity + 1 })) };
        expectError(await checkout(accessToken, changed), 409, "REQUEST_ID_CONFLICT");
        expect((await history(accessToken)).json<IHistory>().pagination.total).toBe(1);
        const requestId = randomUUID();
        const competing = await Promise.all([
            checkout(accessToken, { ...body, requestId }),
            checkout(accessToken, { ...changed, requestId }),
        ]);
        expect(competing.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409]);
        const conflict = competing.find(({ statusCode }) => statusCode === 409);
        if (!conflict) throw new Error("Missing conflict response");
        expectError(conflict, 409, "REQUEST_ID_CONFLICT");
        expect((await history(accessToken)).json<IHistory>().pagination.total).toBe(2);
    });

    it("разделяет владельцев, их повторы, позиции и страницы даже для администратора", async () => {
        const buyer = await authenticate("buyer");
        const admin = await authenticate("admin");
        await expect(
            bootstrapAdmin(admin.user.id, {
                repository: new SqliteAuthorizationRepository(fixture.database),
                now: Date.now,
                newId: randomUUID,
            }),
        ).resolves.toEqual({ status: "changed" });
        const adminLogin = await authenticate("admin", "login");
        const body = await fromCatalog();
        expect((await history(buyer.accessToken)).json<IHistory>().pagination).toEqual({
            page: 1,
            limit: 10,
            total: 0,
            totalPages: 0,
        });

        const response = await checkout(buyer.accessToken, body);
        const order = response.json<IOrder>();
        expect(response.statusCode).toBe(201);
        const forged = await built.app.inject({
            url: OrdersUrl,
            headers: { ...bearer(adminLogin.accessToken), "x-user-id": buyer.user.id },
        });
        expect(forged.statusCode).toBe(200);
        expect(forged.json<IHistory>().items).toEqual([]);
        const adminResponse = await checkout(adminLogin.accessToken, body);
        expect(adminResponse.statusCode).toBe(201);
        const adminOrder = adminResponse.json<IOrder>();
        expect(adminOrder.id).not.toBe(order.id);

        const { requestId } = body;
        const otherKey = randomUUID();
        const changed = { ...body, requestId: otherKey, items: body.items.slice(1) };
        expect((await checkout(adminLogin.accessToken, changed)).statusCode).toBe(201);
        expect((await checkout(buyer.accessToken, { ...body, requestId: otherKey })).statusCode).toBe(201);
        expect((await checkout(buyer.accessToken, body)).json<IOrder>()).toEqual(order);
        expect((await checkout(adminLogin.accessToken, body)).json<IOrder>()).toEqual(adminOrder);
        expectError(await checkout(adminLogin.accessToken, { ...changed, requestId }), 409, "REQUEST_ID_CONFLICT");
        expect((await history(buyer.accessToken)).json<IHistory>().items.map(({ items }) => items.length)).toEqual([
            2, 2,
        ]);
        expect((await history(adminLogin.accessToken)).json<IHistory>().items).toEqual(
            expect.arrayContaining([adminOrder, expect.objectContaining({ items: [adminOrder.items[1]] })]),
        );
        expect((await history(buyer.accessToken, "?page=3&limit=1")).json<IHistory>()).toEqual({
            items: [],
            pagination: { page: 3, limit: 1, total: 2, totalPages: 2 },
        });
    });

    it("считает 10, 11 и 47 заказов с несколькими строками и читает их после перезапуска без XML", async () => {
        const { accessToken } = await authenticate("buyer");
        const body = await fromCatalog();
        const ids: string[] = [];
        for (let count = 1; count <= 47; count++) {
            const response = await checkout(accessToken, { ...body, requestId: randomUUID() });
            expect(response.statusCode).toBe(201);
            ids.push(response.json<IOrder>().id);
            if (count === 1 || count === 10 || count === 11) {
                const page = (await history(accessToken)).json<IHistory>();
                expect(page.items).toHaveLength(Math.min(count, 10));
                expect(page.pagination).toEqual({
                    page: 1,
                    limit: 10,
                    total: count,
                    totalPages: Math.ceil(count / 10),
                });
            }
        }

        await fixture.database("orders").update({ created_at: "2026-01-02T03:04:05.006Z" });
        const sorted = ids.sort().reverse();
        await built.app.close();
        built = await buildApp({ ...env, FEED_FILE: join(dirname(feedFile), "missing.xml") });

        const first = await history(accessToken);
        expect(first.statusCode).toBe(200);
        expect(first.headers["cache-control"]).toBe("no-store");
        expect(first.json<IHistory>().items.map(({ id }) => id)).toEqual(sorted.slice(0, 10));
        const fifth = (await history(accessToken, "?page=5&limit=10")).json<IHistory>();
        expect(fifth.pagination).toEqual({ page: 5, limit: 10, total: 47, totalPages: 5 });
        expect(fifth.items.map(({ id }) => id)).toEqual(sorted.slice(40));
        expect(fifth.items.every(({ items }) => items.length === 2)).toBe(true);
        expect((await history(accessToken, "?page=6")).json<IHistory>()).toEqual({
            items: [],
            pagination: { page: 6, limit: 10, total: 47, totalPages: 5 },
        });
        expectError(await checkout(accessToken, body), 503, "CATALOG_UNAVAILABLE");
    });
});
