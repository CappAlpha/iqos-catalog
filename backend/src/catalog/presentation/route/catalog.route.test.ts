import { buildApp } from "#src/app";
import type { ICatalogPage, ICatalogAvailability } from "#src/catalog/domain/type/catalog.type";
import { createAuthEnv } from "#src/config/testing/auth-env.fixture";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import type { FastifyInstance } from "fastify";
import { ok } from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { RequestListener, Server } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const PrimaryFeed = `<yml_catalog><shop><categories/><offers><offer id="primary"><name>Основной</name>
    <price>0.20</price><currencyId>RUB</currencyId></offer></offers></shop></yml_catalog>`;

describe("GET /api/catalog", () => {
    let app: FastifyInstance | undefined;
    let upstream: Server | undefined;
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;

    beforeAll(async () => {
        fixture = await createTemporaryDatabase();
        await fixture.database.migrate.latest();
    });

    afterAll(async () => {
        await fixture?.dispose();
    });

    async function startApp(env: NodeJS.ProcessEnv = {}) {
        const built = await buildApp({
            ...createAuthEnv(),
            CATALOG_MODE: "local",
            LOG_LEVEL: "silent",
            NODE_ENV: "test",
            SQLITE_PATH: fixture.filename,
            ...env,
        });
        app = built.app;
        return built;
    }

    async function startUpstream(handler: RequestListener): Promise<string> {
        upstream = createServer(handler).listen(0, "127.0.0.1");
        await once(upstream, "listening");
        const address = upstream.address();
        if (!address || typeof address === "string") throw new Error("Test feed server did not start");
        return `http://127.0.0.1:${address.port}/feed`;
    }

    afterEach(async () => {
        const server = upstream;
        if (server) {
            server.closeAllConnections();
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
        await app?.close();
        app = undefined;
        upstream = undefined;
    });

    it("возвращает по 12 групп из локального каталога и общие данные пагинации", async () => {
        const { app } = await startApp();

        const response = await app.inject("/api/catalog");

        expect(response.statusCode).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.headers.etag).toBeUndefined();
        const catalog = response.json<ICatalogPage>();
        expect(catalog).toMatchObject({
            source: "local",
            canCheckout: true,
            catalogVersion: "c1_bdcbcfc385ed6e5dbc44e9cca60fe1b049377920ee6da9714cef5dc1c9003b83",
        });
        expect(catalog).toHaveProperty("fetchedAt", expect.any(Number));
        const second = (await app.inject("/api/catalog?page=2")).json<ICatalogPage>();
        const last = (await app.inject("/api/catalog?page=999")).json<ICatalogPage>();

        expect(catalog.pagination.page).toBe(1);
        expect(catalog.pagination.total).toBeGreaterThan(24);
        expect(second.pagination).toEqual({ ...catalog.pagination, page: 2 });
        expect(catalog.groups).toHaveLength(12);
        expect(second.groups).toHaveLength(12);
        expect(second.groups.some(({ id }) => catalog.groups.some((group) => group.id === id))).toBe(false);
        expect(second.categoryFilters).toEqual(catalog.categoryFilters);
        expect(last.pagination.page).toBe(catalog.pagination.totalPages);
        expect(last.groups).toHaveLength(catalog.pagination.total - (last.pagination.page - 1) * 12);
        expect(catalog).not.toHaveProperty("products");
        expect(catalog).not.toHaveProperty("productsByVariantId");
    });

    it.each([
        "?refresh=",
        "?refresh=true",
        "?refresh=2",
        "?refresh=1&refresh=1",
        "?extra=1",
        "?page=0",
        "?page=1.5",
        "?page=9007199254740992",
        "?page=1&page=2",
        "?sort=random",
        "?cat=1,,2",
    ])("возвращает 400 для недопустимых параметров %s", async (query) => {
        const { app } = await startApp();

        const response = await app.inject(`/api/catalog${query}`);

        expect(response.statusCode).toBe(400);
        expect(response.json()).toHaveProperty("error.code", "VALIDATION_ERROR");
        expect(response.json()).toHaveProperty("error.traceId", expect.any(String));
    });

    it("проверяет цены и наличие по выбранным позициям вне открытой страницы", async () => {
        const { app, catalog } = await startApp();
        const first = (await app.inject("/api/catalog")).json<ICatalogPage>();
        const last = (await app.inject("/api/catalog?page=999")).json<ICatalogPage>();
        const [variant] = last.groups.at(-1)?.variants ?? [];
        ok(variant);
        expect(first.groups.flatMap(({ variants }) => variants).map(({ variantId }) => variantId)).not.toContain(
            variant.variantId,
        );

        const response = await app.inject({
            method: "POST",
            url: "/api/catalog/availability",
            payload: { variantIds: [variant.variantId, `v1_${"0".repeat(64)}`], productIds: ["BV004454"] },
        });
        const snapshot = await catalog.getCatalog();
        const expected = snapshot?.response.products.filter(
            ({ variantId, productId }) => variantId === variant.variantId || productId === "BV004454",
        );

        expect(response.statusCode).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        const availability = response.json<ICatalogAvailability>();
        expect(availability.products).toEqual(expected);
        expect(availability.products.filter(({ productId }) => productId === "BV004454")).toHaveLength(2);
        expect(availability.catalogVersion).toBe(first.catalogVersion);
    });

    it("публикует резерв при отказе основного XML и восстанавливает основной через refresh", async () => {
        let body = "<broken>";
        let requests = 0;
        const url = await startUpstream((_request, reply) => {
            requests++;
            reply.end(body);
        });
        const { app, catalog } = await startApp({ CATALOG_MODE: "remote", FEED_URL: url });

        const reserve = await app.inject("/api/catalog");
        body = PrimaryFeed;
        const cached = await app.inject("/api/catalog");
        const refreshed = await app.inject("/api/catalog?refresh=1");
        body = "<broken>";
        const checkout = await catalog.getForCheckout();
        const nextView = await app.inject("/api/catalog");

        expect(reserve.statusCode).toBe(200);
        expect(reserve.json()).toMatchObject({ source: "reserve", canCheckout: false });
        expect(cached.body).toBe(reserve.body);
        expect(refreshed.statusCode).toBe(200);
        expect(refreshed.json()).toMatchObject({
            source: "primary",
            canCheckout: true,
            groups: [{ variants: [{ productId: "primary", unitPriceMinor: 20 }] }],
        });
        expect(checkout?.response).toMatchObject({ source: "reserve", canCheckout: false });
        expect(nextView.json()).toMatchObject({ source: "reserve", canCheckout: false });
        expect(requests).toBe(3);
    });

    it("возвращает 503 при отказе обоих источников и сохраняет работоспособность health", async () => {
        const url = await startUpstream((_request, reply) => reply.writeHead(502).end());
        const { app } = await startApp({
            CATALOG_MODE: "remote",
            FEED_URL: url,
            FEED_FILE: "assets/feed/nonexistent-catalog-test.xml",
        });

        const response = await app.inject("/api/catalog?refresh=1");

        expect(response.statusCode).toBe(503);
        expect(response.json()).toHaveProperty("error.code", "CATALOG_UNAVAILABLE");
        expect(response.json()).toHaveProperty("error.traceId", expect.any(String));
        expect(response.body).not.toContain("nonexistent-catalog-test");
        expect((await app.inject("/api/health")).statusCode).toBe(200);
    });

    it("ограничивает частоту принудительного обновления отдельно от обычного чтения", async () => {
        const url = await startUpstream((_request, reply) => reply.end(PrimaryFeed));
        const { app } = await startApp({ CATALOG_MODE: "remote", FEED_URL: url });

        for (let count = 0; count < 10; count++) {
            expect((await app.inject("/api/catalog?refresh=1")).statusCode).toBe(200);
        }
        const blocked = await app.inject("/api/catalog?refresh=1");

        expect(blocked.statusCode).toBe(429);
        expect(blocked.headers["retry-after"]).toBeDefined();
        expect(blocked.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
        expect((await app.inject("/api/catalog")).statusCode).toBe(200);
    });

    it("завершает общую загрузку после отмены запроса одним клиентом", async () => {
        const started = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        let requests = 0;
        const url = await startUpstream((_request, reply) => {
            requests++;
            started.resolve();
            void release.promise.then(() => reply.end(PrimaryFeed));
        });
        const { app, catalog } = await startApp({ CATALOG_MODE: "remote", FEED_URL: url });
        const address = await app.listen({ host: "127.0.0.1", port: 0 });
        const controller = new AbortController();
        const cancelled = fetch(`${address}/api/catalog`, { signal: controller.signal }).catch(
            (error: unknown) => error,
        );

        await started.promise;
        const received = catalog.getForCheckout();
        controller.abort();
        const abortError = await cancelled;
        release.resolve();

        expect(abortError).toHaveProperty("name", "AbortError");
        expect((await received)?.response.source).toBe("primary");
        expect((await app.inject("/api/catalog")).json()).toMatchObject({ source: "primary", canCheckout: true });
        expect(requests).toBe(1);
    });
});
