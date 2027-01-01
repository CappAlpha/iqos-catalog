import { compareStructural } from "mobx";

import { CART_STORAGE_KEY } from "../model/constants";
import type { TCartItem, TCartState } from "../model/types";
import {
  isRecord,
  readCartItem,
  readLegacyCart,
  readOrderAttempt,
} from "./cartValidation";
import { storage, supportsCheckoutLock, withCartLock } from "./getStorage";

type TStoredSnapshot = {
  cart: TCartState;
  guest: TCartItem[];
};

const STORAGE_VERSION = 2;
const emptyCart = (): TCartState => ({ items: [], attempt: null });

export const isSameCartState = (left: TCartState, right: TCartState) =>
  compareStructural(left, right);

export const isSameCartItems = (left: TCartItem[], right: TCartItem[]) =>
  compareStructural(left, right);

function readState(
  value: unknown,
  origin: string | null,
  ownerId: string | null,
): TCartState {
  if (value === undefined) return emptyCart();
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error("Некорректное состояние корзины");
  }
  return {
    items: value.items.map((item) => readCartItem(item, false)),
    attempt: readOrderAttempt(value.attempt, origin, ownerId),
  };
}

function readDocument(
  value: unknown,
  standKey: string,
): Record<string, unknown> {
  if (isRecord(value) && value.version === STORAGE_VERSION) {
    if (!isRecord(value.stands))
      throw new Error("Некорректное хранилище корзины");
    return value.stands;
  }
  return {
    [standKey]: {
      guest: { items: readLegacyCart(value), attempt: null },
      owners: {},
    },
  };
}

export class CartStorage {
  public readonly origin: string | null;

  constructor(origin: string | null) {
    this.origin = origin;
  }

  get canCheckout() {
    return supportsCheckoutLock();
  }

  access(
    ownerId: string | null,
    update?: (latest: TStoredSnapshot) => TStoredSnapshot | null,
  ): Promise<TStoredSnapshot> {
    return withCartLock(CART_STORAGE_KEY, async () => {
      const { value } = await storage.get(CART_STORAGE_KEY);
      const parsed: unknown = value === null ? null : JSON.parse(value);
      const standKey = this.origin ?? "offline";
      const stands = readDocument(parsed, standKey);
      const stand = stands[standKey] ?? { owners: {} };
      if (!isRecord(stand) || !isRecord(stand.owners)) {
        throw new Error("Некорректное состояние корзин стенда");
      }

      const guest = readState(stand.guest, this.origin, null);
      const cart = ownerId
        ? readState(stand.owners[ownerId], this.origin, ownerId)
        : guest;
      const latest = { cart, guest: guest.items };
      const next = update?.(latest);
      if (!next) return latest;

      const nextStand = {
        guest: ownerId ? { items: next.guest, attempt: null } : next.cart,
        owners: ownerId
          ? { ...stand.owners, [ownerId]: next.cart }
          : stand.owners,
      };
      // Saving both carts together prevents a guest transfer from being applied twice.
      await storage.set(
        CART_STORAGE_KEY,
        JSON.stringify({
          version: STORAGE_VERSION,
          stands: { ...stands, [standKey]: nextStand },
        }),
      );
      return next;
    });
  }

  async checkout<T>(ownerId: string, operation: () => Promise<T>): Promise<T> {
    if (!this.canCheckout) throw new Error("Web Locks недоступны");

    return withCartLock(
      `${CART_STORAGE_KEY}:checkout:${this.origin}:${ownerId}`,
      operation,
    );
  }
}
