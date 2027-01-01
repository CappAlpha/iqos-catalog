import type { TProduct } from "@/modules/catalog";

type TCartProductDetails = Pick<
  TProduct,
  "name" | "categoryTitle" | "pictureUrl"
>;

export type TCartProduct = TCartProductDetails &
  (
    | { productId: string; variantId: string }
    | { productId: string | null; variantId: null; legacyId: string }
  );

export type TCartItem = {
  product: TCartProduct;
  quantity: number;
};

export type TOrder = TOrderReceipt & {
  date: string;
  currencyId: "RUB";
  items: {
    productId: string;
    variantId: string;
    name: string;
    pictureUrl: string | null;
    unitPriceMinor: number;
    quantity: number;
  }[];
};

export type TOrdersPage = {
  items: TOrder[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

export type TOrderRequest = {
  requestId: string;
  catalogVersion: string;
  items: { variantId: string; quantity: number }[];
};

export type TOrderReceipt = {
  id: string;
  totalPriceMinor: number;
};

export type TWithUserAccess = <T>(
  ownerId: string,
  request: (token: string, signal: AbortSignal) => Promise<T>,
) => Promise<T>;

export type TOrderAttempt = {
  origin: string;
  ownerId: string;
  request: TOrderRequest;
};

export type TCartState = {
  items: TCartItem[];
  attempt: TOrderAttempt | null;
};
