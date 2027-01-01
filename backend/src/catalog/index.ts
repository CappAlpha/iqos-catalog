export { CatalogService } from "#src/catalog/application/service/catalog.service";
export { createFileFeedSource, createRemoteFeedSource } from "#src/catalog/infrastructure/adapter/feed-source.adapter";
export { catalogRoutes } from "#src/catalog/presentation/route/catalog.route";

export type { ICatalogSnapshot, IProduct } from "#src/catalog/domain/type/catalog.type";
