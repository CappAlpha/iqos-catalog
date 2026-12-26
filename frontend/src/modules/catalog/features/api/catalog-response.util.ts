import { isCatalogVariantId } from "../lib/catalog-variant-id.util";
import { CATALOG_DEFAULT } from "../model/constants";
import type {
  IFilterGroup,
  IProductGroup,
  TCatalogAvailability,
  TCatalogMetadata,
  TCatalogPage,
  TProduct,
} from "../model/types";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

const isNullableText = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const isIntegerAtLeast = (value: unknown, min: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min;

const isProduct = (value: unknown): value is TProduct =>
  isRecord(value) &&
  isText(value.productId) &&
  isCatalogVariantId(value.variantId) &&
  isText(value.name) &&
  isNullableText(value.description) &&
  isIntegerAtLeast(value.unitPriceMinor, 0) &&
  value.currencyId === "RUB" &&
  typeof value.available === "boolean" &&
  isText(value.categoryId) &&
  isNullableText(value.categoryTitle) &&
  isNullableText(value.pictureUrl) &&
  isNullableText(value.url);

const isGroup = (value: unknown): value is IProductGroup =>
  isRecord(value) &&
  isText(value.id) &&
  typeof value.baseName === "string" &&
  (value.type === "size" || value.type === "color") &&
  Array.isArray(value.variants) &&
  value.variants.length > 0 &&
  value.variants.every(
    (variant: unknown) =>
      isRecord(variant) &&
      typeof variant.variantLabel === "string" &&
      isProduct(variant),
  );

const isFilter = (value: unknown): value is IFilterGroup =>
  isRecord(value) &&
  (value.key === "devices" ||
    value.key === "sticks" ||
    value.key === "accessories") &&
  isText(value.title) &&
  Array.isArray(value.categories) &&
  value.categories.every(
    (category: unknown) =>
      isRecord(category) && isText(category.id) && isText(category.title),
  );

const isCatalogMetadata = (
  value: unknown,
): value is TCatalogMetadata & Record<string, unknown> =>
  isRecord(value) &&
  (value.source === "local" ||
    value.source === "primary" ||
    value.source === "reserve") &&
  typeof value.canCheckout === "boolean" &&
  (value.source !== "reserve" || !value.canCheckout) &&
  typeof value.catalogVersion === "string" &&
  /^c1_[0-9a-f]{64}$/u.test(value.catalogVersion) &&
  isIntegerAtLeast(value.fetchedAt, 0);

export function isCatalogPage(
  value: unknown,
  requestedPage: number,
): value is TCatalogPage {
  if (!isCatalogMetadata(value) || !isRecord(value.pagination)) return false;

  const { page, total, totalPages } = value.pagination;
  if (!isIntegerAtLeast(page, 1) || !isIntegerAtLeast(total, 0)) return false;

  const { pageSize } = CATALOG_DEFAULT;
  const expectedTotalPages = Math.max(1, Math.ceil(total / pageSize));
  if (
    totalPages !== expectedTotalPages ||
    page !== Math.min(requestedPage, expectedTotalPages)
  ) {
    return false;
  }

  const remaining = total - (page - 1) * pageSize;
  return (
    Array.isArray(value.groups) &&
    value.groups.length === Math.min(pageSize, remaining) &&
    value.groups.every(isGroup) &&
    Array.isArray(value.categoryFilters) &&
    value.categoryFilters.every(isFilter)
  );
}

export const isCatalogAvailability = (
  value: unknown,
): value is TCatalogAvailability =>
  isCatalogMetadata(value) &&
  Array.isArray(value.products) &&
  value.products.every(isProduct);
