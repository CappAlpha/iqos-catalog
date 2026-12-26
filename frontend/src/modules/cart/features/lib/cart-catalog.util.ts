import type { TProduct } from "@/modules/catalog";

import type { TCartItem, TCartProduct } from "../model/types";

export function cartItemKey({ product }: TCartItem): string {
  if (product.variantId !== null) return product.variantId;

  return `legacy:${JSON.stringify([product.legacyId, product.productId, product.name])}`;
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
