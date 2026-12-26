import { CatalogListingModel } from "#src/catalog/domain/model/catalog-listing.model";
import type { ICatalogPageRequest, IProduct, TCatalogSort } from "#src/catalog/domain/type/catalog.type";
import { expect, it } from "vitest";

const request: ICatalogPageRequest = { page: 1, categoryIds: [], sort: "nameAsc" };

function product(name: string, unitPriceMinor: number, categoryId = "devices"): IProduct {
    return {
        productId: name,
        variantId: name,
        name,
        unitPriceMinor,
        categoryId,
        description: null,
        currencyId: "RUB",
        categoryTitle: null,
        pictureUrl: null,
        url: null,
        available: true,
    };
}

it.each<[TCatalogSort, number[]]>([
    ["nameAsc", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0]],
    ["nameDesc", [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]],
    ["priceAsc", [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]],
    ["priceDesc", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0]],
])("применяет сортировку %s ко всем карточкам до разбиения по страницам", (sort, order) => {
    const products = Array.from({ length: 15 }, (_, i) => ({
        ...product(`Устройство ${i}`, 1500 - i * 100),
        available: i !== 0,
    })).reverse();
    const listing = new CatalogListingModel({ categories: [], products });

    const first = listing.getPage({ ...request, sort });
    const second = listing.getPage({ ...request, sort, page: 2 });

    const names = order.map((i) => `Устройство ${i}`);
    expect(first.groups.map(({ baseName }) => baseName)).toEqual(names.slice(0, 12));
    expect(second.groups.map(({ baseName }) => baseName)).toEqual(names.slice(12));
    expect(second.pagination).toEqual({ page: 2, total: 15, totalPages: 2 });
});

it("учитывает совпадающие категории и их потомков по всему каталогу", () => {
    const categories = [
        { id: "devices", title: "Устройства", parentId: null },
        { id: "devices-2", title: " устройства ", parentId: null },
        { id: "series", title: "Серия", parentId: "devices-2" },
    ];
    const products = [
        ...Array.from({ length: 15 }, (_, i) => product(`Аксессуар ${i}`, 900, "accessories")),
        product("Модель, чёрный", 100, "series"),
        product("Модель, белый", 300, "accessories"),
        product("Другая модель", 200, "devices"),
    ];
    const listing = new CatalogListingModel({ categories, products });

    const first = listing.getPage(request);
    const filtered = listing.getPage({ ...request, page: 2, categoryIds: ["devices"], sort: "priceAsc" });
    const empty = listing.getPage({ ...request, page: 2, categoryIds: ["missing"] });

    expect(first.groups.every(({ baseName }) => baseName.startsWith("Аксессуар"))).toBe(true);
    expect(filtered.pagination).toEqual({ page: 1, total: 2, totalPages: 1 });
    expect(filtered.groups).toMatchObject([
        { id: "color:Модель", variants: [{ variantLabel: "чёрный" }] },
        { id: "color:Другая модель", variants: [{ variantLabel: "Стандарт" }] },
    ]);
    expect(filtered.groups[0]?.variants).toHaveLength(1);
    expect(first.categoryFilters).toEqual(filtered.categoryFilters);
    expect(filtered.categoryFilters[0]?.categories).toEqual([
        { id: "devices", title: "Устройства" },
        { id: "series", title: "Серия" },
    ]);
    expect(empty).toMatchObject({ groups: [], pagination: { page: 1, total: 0, totalPages: 1 } });
});

it("сохраняет пачку и блок в одной карточке при смене цен и порядка", () => {
    const pack = { ...product("Стики, пачка", 21015), productId: "BV004454" };
    const block = { ...product("Стики, блок", 200000), productId: pack.productId };
    const before = new CatalogListingModel({ products: [pack, block], categories: [] }).getPage(request);
    const after = new CatalogListingModel({
        products: [block, { ...pack, unitPriceMinor: 200001 }],
        categories: [],
    }).getPage(request);

    expect(before.groups).toHaveLength(1);
    expect(after.groups).toHaveLength(1);
    expect(after.groups[0]?.id).toBe(before.groups[0]?.id);
    expect(before.groups[0]?.variants.map(({ variantLabel }) => variantLabel)).toEqual(["Пачка", "Блок"]);
    expect(after.groups[0]?.variants.map(({ variantLabel }) => variantLabel)).toEqual(["Блок", "Пачка"]);
});

it("сохраняет ключ цветовой группы при исчезновении её первого варианта", () => {
    const black = product("Устройство, чёрный", 100);
    const white = product("Устройство, белый", 120);
    const before = new CatalogListingModel({ products: [black, white], categories: [] }).getPage(request);
    const after = new CatalogListingModel({ products: [white], categories: [] }).getPage(request);

    expect(after.groups[0]?.id).toBe(before.groups[0]?.id);
    expect(after.groups[0]?.variants.map(({ variantLabel }) => variantLabel)).toEqual(["белый"]);
});
