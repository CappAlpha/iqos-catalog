import type { IFeedSource } from "#src/catalog/application/interface/feed-source.interface";
import { CatalogService } from "#src/catalog/application/service/catalog.service";
import type { ICatalogFeed, IProduct } from "#src/catalog/domain/type/catalog.type";
import { createVariantId } from "#src/catalog/domain/util/catalog.util";
import { describe, expect, it, vi } from "vitest";

function product(name: string, unitPriceMinor = 100): IProduct {
    return {
        productId: "007",
        variantId: createVariantId("007", name),
        name,
        description: null,
        unitPriceMinor,
        currencyId: "RUB",
        available: true,
        categoryId: "1",
        categoryTitle: null,
        pictureUrl: null,
        url: null,
    };
}

describe("Снимок каталога", () => {
    it("держит кеш до истечения TTL и отбрасывает его при сбое свежей загрузки", async () => {
        let time = 1_000;
        const old = { categories: [], products: [product("Пачка")] };
        const file = { load: vi.fn<IFeedSource["load"]>().mockResolvedValueOnce(old).mockResolvedValue(null) };
        const catalog = new CatalogService({ mode: "local", file }, 200, () => time);

        const first = await catalog.getCatalog();
        time = 1_199;
        const cached = await catalog.getCatalog();
        time = 1_200;
        const expired = await catalog.getCatalog();

        expect(cached).toBe(first);
        expect(first?.response.fetchedAt).toBe(1_000);
        expect(expired).toBeNull();
        expect(await catalog.getCatalog()).toBeNull();
        expect(file.load).toHaveBeenCalledTimes(3);
    });

    it("объединяет обновления и использует свежий снимок при следующем оформлении", async () => {
        const pending = Promise.withResolvers<ICatalogFeed | null>();
        const first = { categories: [], products: [product("Пачка")] };
        const latest = { categories: [], products: [product("Пачка", 101)] };
        const primary = {
            load: vi.fn<IFeedSource["load"]>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(latest),
        };
        const file = { load: vi.fn<IFeedSource["load"]>() };
        const catalog = new CatalogService({ mode: "remote", file, primary }, 10_000);

        const view = catalog.getCatalog();
        const refresh = catalog.getCatalog(true);
        const checkout = catalog.getForCheckout();
        pending.resolve(first);
        const [viewed, refreshed, purchased] = await Promise.all([view, refresh, checkout]);
        const nextCheckout = await catalog.getForCheckout();

        expect(viewed).toBe(refreshed);
        expect(refreshed).toBe(purchased);
        expect(primary.load).toHaveBeenCalledTimes(2);
        expect(file.load).not.toHaveBeenCalled();
        expect(nextCheckout?.productsByVariantId.get(createVariantId("007", "Пачка"))?.unitPriceMinor).toBe(101);
        expect(await catalog.getCatalog()).toBe(nextCheckout);
    });

    it("меняет версию при смене цены, доступности и источника, сохраняя её при смене порядка и описания", async () => {
        const pack = product("Пачка");
        const carton = product("Блок", 1000);
        const original = { categories: [], products: [pack, carton] };
        const reordered = { categories: [], products: [{ ...carton, description: "Описание" }, pack] };
        const priceChange = { categories: [], products: [{ ...pack, unitPriceMinor: 101 }, carton] };
        const availabilityChange = { categories: [], products: [{ ...pack, available: false }, carton] };
        const primary = {
            load: vi
                .fn<IFeedSource["load"]>()
                .mockResolvedValueOnce(original)
                .mockResolvedValueOnce(reordered)
                .mockResolvedValueOnce(priceChange)
                .mockResolvedValueOnce(availabilityChange)
                .mockResolvedValueOnce(null),
        };
        const file = { load: vi.fn<IFeedSource["load"]>().mockResolvedValue(original) };
        const catalog = new CatalogService({ mode: "remote", file, primary }, 1);

        const results = [];
        for (let count = 0; count < 5; count++) {
            results.push((await catalog.getCatalog(true))?.response);
        }

        const versions = results.map((response) => response?.catalogVersion);
        expect(versions[0]).toMatch(/^c1_[0-9a-f]{64}$/u);
        expect(versions[1]).toBe(versions[0]);
        expect(new Set(versions).size).toBe(4);
        expect(results.at(-1)).toMatchObject({ source: "reserve", canCheckout: false });
    });
});
