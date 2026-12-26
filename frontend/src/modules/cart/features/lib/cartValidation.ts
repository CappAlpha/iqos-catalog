import { MAX_ORDER_ITEMS, MAX_ORDER_ITEM_QUANTITY } from "../model/constants";
import type { TCartItem, TOrderAttempt, TOrderRequest } from "../model/types";

export const CART_STORAGE_VERSION = 1;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const optionalText = (value: unknown): string | null =>
  isText(value) ? value : null;

const isQuantity = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export function readCartItem(value: unknown, isLegacy: boolean): TCartItem {
  if (
    !isRecord(value) ||
    !isRecord(value.product) ||
    !isQuantity(value.quantity)
  ) {
    throw new Error("Некорректная позиция корзины");
  }

  const { product, quantity } = value;
  if (!isText(product.name)) throw new Error("Отсутствует название товара");

  const details = {
    name: product.name,
    categoryTitle: optionalText(product.categoryTitle),
    pictureUrl: optionalText(product.pictureUrl),
  };

  if (isLegacy && isText(product.id)) {
    return {
      product: {
        ...details,
        variantId: null,
        productId: optionalText(product.originalId),
        legacyId: product.id,
      },
      quantity,
    };
  }

  if (!isLegacy && product.variantId === null && isText(product.legacyId)) {
    return {
      product: {
        ...details,
        variantId: null,
        productId: optionalText(product.productId),
        legacyId: product.legacyId,
      },
      quantity,
    };
  }

  if (!isLegacy && isText(product.productId) && isText(product.variantId)) {
    return {
      product: {
        ...details,
        productId: product.productId,
        variantId: product.variantId,
      },
      quantity,
    };
  }

  throw new Error("Неизвестный идентификатор позиции корзины");
}

export function readLegacyCart(value: unknown): TCartItem[] {
  if (value === null) return [];
  if (Array.isArray(value))
    return value.map((item) => readCartItem(item, true));

  if (
    isRecord(value) &&
    value.version === CART_STORAGE_VERSION &&
    Array.isArray(value.items)
  ) {
    return value.items.map((item) => readCartItem(item, false));
  }

  throw new Error("Неизвестный формат корзины");
}

export function readOrderAttempt(
  value: unknown,
  origin: string | null,
  ownerId: string | null,
): TOrderAttempt | null {
  if (value === null) return null;
  if (
    !origin ||
    !ownerId ||
    !isRecord(value) ||
    value.origin !== origin ||
    value.ownerId !== ownerId ||
    !isRecord(value.request)
  )
    throw new Error("Некорректный владелец попытки оформления");

  const { requestId, catalogVersion, items } = value.request;
  if (
    typeof requestId !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId) ||
    !isText(catalogVersion) ||
    !Array.isArray(items) ||
    items.length === 0 ||
    items.length > MAX_ORDER_ITEMS
  )
    throw new Error("Некорректная попытка оформления");

  const lines = items.map((item: unknown): TOrderRequest["items"][number] => {
    if (
      !isRecord(item) ||
      !isText(item.variantId) ||
      !isQuantity(item.quantity) ||
      item.quantity > MAX_ORDER_ITEM_QUANTITY
    )
      throw new Error("Некорректная позиция заказа");
    return { variantId: item.variantId, quantity: item.quantity };
  });
  if (new Set(lines.map(({ variantId }) => variantId)).size !== lines.length) {
    throw new Error("Повторяющиеся позиции заказа");
  }
  return {
    origin,
    ownerId,
    request: { requestId, catalogVersion, items: lines },
  };
}
