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

export interface ICatalogResponse extends ICatalogFeed {
    readonly source: TCatalogSource;
    readonly canCheckout: boolean;
    readonly catalogVersion: string;
    readonly fetchedAt: number;
}

export interface ICatalogSnapshot {
    readonly response: ICatalogResponse;
    readonly productsByVariantId: ReadonlyMap<string, IProduct>;
}
