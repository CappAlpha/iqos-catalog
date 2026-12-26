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

export type TCategory = {
  id: string;
  title: string;
  parentId: string | null;
};

export type TMergedCategory = Pick<TCategory, "id" | "title"> & {
  ids: string[];
};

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

export type TCatalogResult = {
  categories: TCategory[];
  products: TProduct[];
  source: "local" | "primary" | "reserve";
  canCheckout: boolean;
  catalogVersion: string;
  fetchedAt: number;
};

export type TPaginationItem =
  { type: "page"; value: number } | { type: "dots"; side: "left" | "right" };
