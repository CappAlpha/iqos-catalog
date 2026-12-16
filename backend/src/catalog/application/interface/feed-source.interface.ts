import type { ICatalogFeed } from "#src/catalog/domain/type/catalog.type";

export interface IFeedSource {
    load(): Promise<ICatalogFeed | null>;
}
