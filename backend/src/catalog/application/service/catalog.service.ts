import type { IFeedSource } from "#src/catalog/application/interface/feed-source.interface";
import type { ICatalogSnapshot, TCatalogSource } from "#src/catalog/domain/type/catalog.type";
import { createCatalogVersion } from "#src/catalog/domain/util/catalog.util";

type TCatalogSources =
    { mode: "local"; file: IFeedSource } | { mode: "remote"; primary: IFeedSource; file: IFeedSource };

export class CatalogService {
    private readonly sources: TCatalogSources;
    private readonly cacheTtlMs: number;
    private readonly now: () => number;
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
