import { ApiClient, ApiError } from "@/shared/api";
import { API_ORIGIN } from "@/shared/config/env";

import type { TCatalogResult, TCategory, TProduct } from "../model/types";

const client = new ApiClient(API_ORIGIN);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

const isNullableText = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const isCategory = (value: unknown): value is TCategory =>
  isRecord(value) &&
  isText(value.id) &&
  isText(value.title) &&
  isNullableText(value.parentId);

const isProduct = (value: unknown): value is TProduct =>
  isRecord(value) &&
  isText(value.productId) &&
  typeof value.variantId === "string" &&
  /^v1_[0-9a-f]{64}$/u.test(value.variantId) &&
  isText(value.name) &&
  isNullableText(value.description) &&
  typeof value.unitPriceMinor === "number" &&
  Number.isSafeInteger(value.unitPriceMinor) &&
  value.unitPriceMinor >= 0 &&
  value.currencyId === "RUB" &&
  typeof value.available === "boolean" &&
  isText(value.categoryId) &&
  isNullableText(value.categoryTitle) &&
  isNullableText(value.pictureUrl) &&
  isNullableText(value.url);

const isCatalog = (value: unknown): value is TCatalogResult =>
  isRecord(value) &&
  Array.isArray(value.categories) &&
  value.categories.every(isCategory) &&
  Array.isArray(value.products) &&
  value.products.length > 0 &&
  value.products.every(isProduct) &&
  (value.source === "local" ||
    value.source === "primary" ||
    value.source === "reserve") &&
  typeof value.canCheckout === "boolean" &&
  (value.source !== "reserve" || !value.canCheckout) &&
  typeof value.catalogVersion === "string" &&
  /^c1_[0-9a-f]{64}$/u.test(value.catalogVersion) &&
  typeof value.fetchedAt === "number" &&
  Number.isSafeInteger(value.fetchedAt) &&
  value.fetchedAt >= 0;

export async function fetchCatalog(
  signal: AbortSignal,
  shouldRefresh = false,
): Promise<TCatalogResult> {
  const data = await client.catalog(signal, shouldRefresh);
  if (!isCatalog(data)) throw new ApiError("BAD_RESPONSE", 200);

  return data;
}
