import {
  isCatalogVariantId,
  type TCatalogLookup,
  type TProduct,
} from "@/modules/catalog";

import type { TCartItem, TCartProduct } from "../model/types";

export interface ICartCatalog {
  products: ReadonlyMap<string, TProduct>;
  checkedVariantIds: ReadonlySet<string>;
  checkedProductIds: ReadonlySet<string>;
}

export function cartItemKey({ product }: TCartItem): string {
  if (product.variantId !== null) return product.variantId;

  return `legacy:${JSON.stringify([product.legacyId, product.productId, product.name])}`;
}

export function getCatalogLookup(items: readonly TCartItem[]): TCatalogLookup {
  const variantIds = new Set<string>();
  const productIds = new Set<string>();
  for (const { product } of items) {
    if (product.variantId === null) {
      productIds.add(product.productId ?? product.legacyId);
    } else if (isCatalogVariantId(product.variantId)) {
      variantIds.add(product.variantId);
    }
  }

  return { variantIds: [...variantIds], productIds: [...productIds] };
}

export function wasCartProductChecked(
  product: TCartProduct,
  catalog: ICartCatalog,
): boolean {
  if (product.variantId === null) {
    return catalog.checkedProductIds.has(product.productId ?? product.legacyId);
  }

  return (
    catalog.checkedVariantIds.has(product.variantId) ||
    catalog.checkedProductIds.has(product.productId) ||
    !isCatalogVariantId(product.variantId)
  );
}

export function toCartProduct({
  productId,
  variantId,
  name,
  pictureUrl,
  categoryTitle,
}: TProduct): TCartProduct {
  return { productId, variantId, name, pictureUrl, categoryTitle };
}

export function matchCartProduct(
  product: TCartProduct,
  catalog: ReadonlyMap<string, TProduct>,
): TProduct | undefined {
  if (product.variantId !== null) return catalog.get(product.variantId);

  const productId = product.productId ?? product.legacyId;
  const name = product.name.trim();
  let match: TProduct | undefined;
  for (const candidate of catalog.values()) {
    if (candidate.productId !== productId) continue;
    if (product.productId !== null && candidate.name.trim() !== name) continue;
    if (match) return undefined;
    match = candidate;
  }

  return match?.name.trim() === name ? match : undefined;
}
