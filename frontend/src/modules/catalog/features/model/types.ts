export type TSortKey = "nameAsc" | "nameDesc" | "priceAsc" | "priceDesc";

export type TFilterGroupKey = "devices" | "sticks" | "accessories";

export interface IFilterGroup {
  key: TFilterGroupKey;
  title: string;
  categories: Array<{
    id: string;
    title: string;
  }>;
}

export type TProduct = {
  productId: string;
  variantId: string;
  name: string;
  description: string | null;
  unitPriceMinor: number;
  currencyId: "RUB";
  categoryId: string;
  categoryTitle: string | null;
  pictureUrl: string | null;
  url: string | null;
  available: boolean;
};

export interface IProductGroup {
  id: string;
  baseName: string;
  type: "size" | "color";
  variants: (TProduct & { variantLabel: string })[];
}

export type TCatalogMetadata = {
  source: "local" | "primary" | "reserve";
  canCheckout: boolean;
  catalogVersion: string;
  fetchedAt: number;
};

export type TCatalogPage = TCatalogMetadata & {
  groups: IProductGroup[];
  categoryFilters: IFilterGroup[];
  pagination: { page: number; total: number; totalPages: number };
};

export type TCatalogPageRequest = {
  page: number;
  sort: TSortKey;
  categories: string;
};

export type TCatalogLookup = { variantIds: string[]; productIds: string[] };

export type TCatalogAvailability = TCatalogMetadata & { products: TProduct[] };
