export interface ICategory {
    readonly id: string;
    readonly title: string;
    readonly parentId: string | null;
}

export interface IProduct {
    readonly productId: string;
    readonly variantId: string;
    readonly name: string;
    readonly description: string | null;
    readonly unitPriceMinor: number;
    readonly currencyId: "RUB";
    readonly available: boolean;
    readonly categoryId: string;
    readonly categoryTitle: string | null;
    readonly pictureUrl: string | null;
    readonly url: string | null;
}

export interface ICatalogFeed {
    readonly categories: readonly ICategory[];
    readonly products: readonly IProduct[];
}

export type TCatalogSource = "local" | "primary" | "reserve";

export interface ICatalogMetadata {
    readonly source: TCatalogSource;
    readonly canCheckout: boolean;
    readonly catalogVersion: string;
    readonly fetchedAt: number;
}

export type TCatalogResponse = ICatalogFeed & ICatalogMetadata;

export const CATALOG_PAGE_SIZE = 12;
export const CatalogSortKeys = ["nameAsc", "nameDesc", "priceAsc", "priceDesc"] as const;
export type TCatalogSort = (typeof CatalogSortKeys)[number];
export const CatalogFilterKeys = ["devices", "sticks", "accessories"] as const;
type TCatalogFilterKey = (typeof CatalogFilterKeys)[number];

export interface ICatalogPageRequest {
    readonly page: number;
    readonly sort: TCatalogSort;
    readonly categoryIds: readonly string[];
}

export interface IProductGroup {
    readonly id: string;
    readonly baseName: string;
    readonly type: "size" | "color";
    readonly variants: readonly [TCatalogVariant, ...TCatalogVariant[]];
}

export type TCatalogVariant = IProduct & { readonly variantLabel: string };

export interface ICatalogFilter {
    readonly key: TCatalogFilterKey;
    readonly title: string;
    readonly categories: readonly Pick<ICategory, "id" | "title">[];
}

export interface ICatalogPage extends ICatalogMetadata {
    readonly groups: readonly IProductGroup[];
    readonly categoryFilters: readonly ICatalogFilter[];
    readonly pagination: { readonly page: number; readonly total: number; readonly totalPages: number };
}

export const CATALOG_LOOKUP_LIMIT = 500;

export interface ICatalogLookup {
    readonly variantIds: readonly string[];
    readonly productIds: readonly string[];
}

export interface ICatalogAvailability extends ICatalogMetadata {
    readonly products: readonly IProduct[];
}

export interface ICatalogSnapshot {
    readonly response: TCatalogResponse;
    readonly productsByVariantId: ReadonlyMap<string, IProduct>;
}
