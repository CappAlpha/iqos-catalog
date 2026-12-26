import { ApiClient, ApiError, ensureOnline } from "@/shared/api";

import { MAX_ORDER_ITEM_QUANTITY } from "../model/constants";
import type { TOrder, TOrdersPage, TWithUserAccess } from "../model/types";

export type TFetchOrders = (
  ownerId: string,
  page: number,
  limit: number,
  signal: AbortSignal,
) => Promise<TOrdersPage>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isNonnegativeInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isOrderItem = (value: unknown): value is TOrder["items"][number] =>
  isRecord(value) &&
  typeof value.productId === "string" &&
  typeof value.variantId === "string" &&
  value.variantId.length > 0 &&
  typeof value.name === "string" &&
  (value.pictureUrl === null || typeof value.pictureUrl === "string") &&
  isNonnegativeInteger(value.unitPriceMinor) &&
  isNonnegativeInteger(value.quantity) &&
  value.quantity > 0 &&
  value.quantity <= MAX_ORDER_ITEM_QUANTITY;

const isOrder = (value: unknown): value is TOrder =>
  isRecord(value) &&
  typeof value.id === "string" &&
  value.id.length > 0 &&
  typeof value.date === "string" &&
  Number.isFinite(Date.parse(value.date)) &&
  value.currencyId === "RUB" &&
  isNonnegativeInteger(value.totalPriceMinor) &&
  Array.isArray(value.items) &&
  value.items.every(isOrderItem);

function isOrdersPage(
  value: unknown,
  page: number,
  limit: number,
): value is TOrdersPage {
  if (!isRecord(value) || !isRecord(value.pagination)) return false;

  const { pagination, items } = value;
  return (
    pagination.page === page &&
    pagination.limit === limit &&
    isNonnegativeInteger(pagination.total) &&
    pagination.totalPages === Math.ceil(pagination.total / limit) &&
    Array.isArray(items) &&
    items.length <= limit &&
    items.every(isOrder)
  );
}

export function createOrdersFetcher(
  origin: string | null,
  withUserAccess: TWithUserAccess,
): TFetchOrders {
  const api = new ApiClient(origin);

  return (ownerId, page, limit, signal) =>
    withUserAccess(ownerId, async (token, authSignal) => {
      const requestSignal = AbortSignal.any([signal, authSignal]);
      requestSignal.throwIfAborted();
      ensureOnline();
      const response = await api.orders(token, page, limit, requestSignal);
      if (!isOrdersPage(response, page, limit))
        throw new ApiError("BAD_RESPONSE", 200);

      return response;
    });
}
