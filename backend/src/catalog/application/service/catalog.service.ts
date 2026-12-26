import type { IFeedSource } from "#src/catalog/application/interface/feed-source.interface";
import { CatalogListingModel } from "#src/catalog/domain/model/catalog-listing.model";
import type {
    ICatalogAvailability,
    ICatalogLookup,
    ICatalogPage,
    ICatalogPageRequest,
    ICatalogSnapshot,
    TCatalogSource,
} from "#src/catalog/domain/type/catalog.type";
import { createCatalogVersion } from "#src/catalog/domain/util/catalog.util";

type TCatalogSources =
    { mode: "local"; file: IFeedSource } | { mode: "remote"; primary: IFeedSource; file: IFeedSource };

export class CatalogService {
    private readonly sources: TCatalogSources;
    private readonly cacheTtlMs: number;
    private readonly now: () => number;
    private readonly listings = new WeakMap<ICatalogSnapshot, CatalogListingModel>();
    private snapshot: ICatalogSnapshot | null = null;
    private pending: Promise<ICatalogSnapshot | null> | null = null;

    constructor(sources: TCatalogSources, cacheTtlMs: number, now: () => number = Date.now) {
        this.sources = sources;
        this.cacheTtlMs = cacheTtlMs;
        this.now = now;
    }

    public getCatalog(shouldRefresh = false): Promise<ICatalogSnapshot | null> {
        if (this.pending) return this.pending;

        if (!shouldRefresh && this.snapshot) {
            const age = this.now() - this.snapshot.response.fetchedAt;
            if (age >= 0 && age < this.cacheTtlMs) return Promise.resolve(this.snapshot);
        }

        this.pending = this.refresh().finally(() => {
            this.pending = null;
        });
        return this.pending;
    }

    public getForCheckout(): Promise<ICatalogSnapshot | null> {
        return this.getCatalog(true);
    }

    public async getPage(query: ICatalogPageRequest, shouldRefresh: boolean): Promise<ICatalogPage | null> {
        const snapshot = await this.getCatalog(shouldRefresh);
        if (!snapshot) return null;

        const { products, categories, ...metadata } = snapshot.response;
        let listing = this.listings.get(snapshot);
        if (!listing) {
            listing = new CatalogListingModel({ products, categories });
            this.listings.set(snapshot, listing);
        }
        return { ...metadata, ...listing.getPage(query) };
    }

    public async getAvailability(query: ICatalogLookup, shouldRefresh: boolean): Promise<ICatalogAvailability | null> {
        const snapshot = await this.getCatalog(shouldRefresh);
        if (!snapshot) return null;

        const { products, source, canCheckout, catalogVersion, fetchedAt } = snapshot.response;
        const variantIds = new Set(query.variantIds);
        const productIds = new Set(query.productIds);

        return {
            source,
            canCheckout,
            catalogVersion,
            fetchedAt,
            products: products.filter(
                ({ variantId, productId }) => variantIds.has(variantId) || productIds.has(productId),
            ),
        };
    }

    private async refresh(): Promise<ICatalogSnapshot | null> {
        const { sources } = this;
        const primary = sources.mode === "remote" ? await this.loadSnapshot(sources.primary, "primary") : null;
        const fileSource = sources.mode === "local" ? "local" : "reserve";

        this.snapshot = primary ?? (await this.loadSnapshot(sources.file, fileSource));
        return this.snapshot;
    }

    private async loadSnapshot(feedSource: IFeedSource, source: TCatalogSource): Promise<ICatalogSnapshot | null> {
        const feed = await feedSource.load();
        if (!feed) return null;

        const productsByVariantId = new Map(feed.products.map((product) => [product.variantId, product]));
        const canCheckout = source !== "reserve";

        return {
            response: {
                ...feed,
                source,
                canCheckout,
                catalogVersion: createCatalogVersion(source, canCheckout, feed.products),
                fetchedAt: this.now(),
            },
            productsByVariantId,
        };
    }
}
