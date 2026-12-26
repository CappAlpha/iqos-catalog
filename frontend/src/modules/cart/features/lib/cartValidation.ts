import type { TCartItem, TOrder } from "../model/types";

export const CART_STORAGE_VERSION = 1;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const optionalText = (value: unknown): string | null =>
  isText(value) ? value : null;

const isQuantity = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function readCartItem(value: unknown, isLegacy: boolean): TCartItem {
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

export function readCartItems(stored: string | null): TCartItem[] {
  if (stored === null) return [];

  const value: unknown = JSON.parse(stored);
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

export const writeCartItems = (items: TCartItem[]): string =>
  JSON.stringify({ version: CART_STORAGE_VERSION, items });

const isOrderItem = (value: unknown): value is TOrder["items"][number] =>
  isRecord(value) &&
  isRecord(value.product) &&
  isText(value.product.id) &&
  isText(value.product.name) &&
  isQuantity(value.quantity);

const isOrder = (value: unknown): value is TOrder =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.date === "string" &&
  Array.isArray(value.items) &&
  value.items.every(isOrderItem) &&
  typeof value.totalPrice === "number" &&
  Number.isFinite(value.totalPrice);

export function readLocalOrders(stored: string | null): TOrder[] {
  if (stored === null) return [];

  const value: unknown = JSON.parse(stored);
  if (!Array.isArray(value) || !value.every(isOrder)) {
    throw new Error("Некорректная история заказов");
  }

  return value;
}
