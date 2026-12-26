import { ApiClient, ApiError, ensureOnline } from "@/shared/api";

import type {
  TOrderReceipt,
  TOrderRequest,
  TWithUserAccess,
} from "../model/types";

export type TCreateOrder = (
  ownerId: string,
  request: TOrderRequest,
  signal: AbortSignal,
) => Promise<TOrderReceipt>;

export function createOrderSender(
  origin: string | null,
  withUserAccess: TWithUserAccess,
): TCreateOrder {
  const api = new ApiClient(origin);

  return async (ownerId, request, signal) =>
    withUserAccess(ownerId, async (token, authSignal) => {
      ensureOnline();
      const response = await api.createOrder(
        token,
        request,
        AbortSignal.any([signal, authSignal]),
      );

      if (
        typeof response !== "object" ||
        response === null ||
        !("id" in response) ||
        typeof response.id !== "string" ||
        !response.id.trim() ||
        !("totalPriceMinor" in response) ||
        typeof response.totalPriceMinor !== "number" ||
        !Number.isSafeInteger(response.totalPriceMinor) ||
        response.totalPriceMinor < 0 ||
        !("currencyId" in response) ||
        response.currencyId !== "RUB"
      ) {
        throw new ApiError("BAD_RESPONSE");
      }

      return { id: response.id, totalPriceMinor: response.totalPriceMinor };
    });
}
