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

export type TOrder = {
  id: string;
  date: string;
  items: { product: { id: string; name: string }; quantity: number }[];
  totalPrice: number;
};
