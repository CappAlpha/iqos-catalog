import { autorun } from "mobx";
import { queryClient } from "mobx-tanstack-query/preset";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  catalogQuery,
  watchCatalog,
  type TCatalogResult,
  type TProduct,
} from "@/modules/catalog";
import type { showToast } from "@/shared/lib/showToast";

import { cartItemKey } from "../../features/lib/cart-catalog.util";
import { CartM } from "../../features/model/cartM";
import {
  CART_STORAGE_KEY,
  ORDERS_STORAGE_KEY,
} from "../../features/model/constants";

const mocks = vi.hoisted(() => ({
  get: vi.fn<(key: string) => Promise<{ value: string | null }>>(),
  set: vi.fn<(key: string, value: string) => Promise<void>>(),
  fetchCatalog: vi.fn<() => Promise<TCatalogResult>>(),
  toast: vi.fn<typeof showToast>(),
}));

vi.mock("../../features/lib/getStorage", () => ({ storage: mocks }));
vi.mock("@/modules/catalog/features/api/fetchCatalog", () => ({
  fetchCatalog: mocks.fetchCatalog,
}));
vi.mock("@/shared/lib/showToast", () => ({ showToast: mocks.toast }));

const pack: TProduct = {
  productId: "BV004454",
  variantId: `v1_${"1".repeat(64)}`,
  name: "Стики, пачка",
  description: null,
  unitPriceMinor: 21015,
  currencyId: "RUB",
  categoryId: "sticks",
  categoryTitle: null,
  pictureUrl: null,
  url: null,
  available: true,
};
const block = {
  ...pack,
  variantId: `v1_${"2".repeat(64)}`,
  name: "Стики, блок",
  unitPriceMinor: 200000,
};
const local: TCatalogResult = {
  products: [block, pack],
  categories: [],
  source: "local",
  canCheckout: true,
  fetchedAt: 1,
  catalogVersion: "c1_test",
};
const reserve: TCatalogResult = {
  ...local,
  source: "reserve",
  canCheckout: false,
  products: [{ ...pack, available: false, unitPriceMinor: 1 }, block],
};
const oldPack = {
  product: {
    id: "BV004454_0",
    originalId: "BV004454",
    name: ` ${pack.name} `,
    price: 99,
  },
  quantity: 2,
};
const readStoredCart = (value: string | null) =>
  mocks.get.mockImplementation((key) =>
    Promise.resolve({ value: key === CART_STORAGE_KEY ? value : null }),
  );

const makeCart = () => {
  const refresh = vi
    .fn<() => Promise<TCatalogResult>>()
    .mockResolvedValue(local);
  const cart = new CartM(async () => {
    const catalog = await refresh();
    cart.syncCatalogAndNotify(catalog);
    return catalog;
  });
  return { cart, refresh };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  readStoredCart(JSON.stringify([oldPack]));
  mocks.set.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("сверяет корзину по исходному ID и полному названию при прямом открытии", async () => {
  mocks.fetchCatalog.mockResolvedValue(local);
  const { cart } = makeCart();
  await cart.loadStore();

  expect(cart.hasAvailableItems).toBe(false);
  expect(cart.totalPriceMinor).toBe(0);

  const stopWatching = watchCatalog(cart.syncCatalogAndNotify);
  const stopObserving = autorun(() => void catalogQuery.isFetching);
  try {
    await vi.waitFor(() => expect(cart.totalPriceMinor).toBe(42030));
    expect(mocks.fetchCatalog).toHaveBeenCalledTimes(1);
    expect(cart.getCartItem(pack.variantId)).toMatchObject({
      quantity: 2,
      product: { name: pack.name },
    });
    expect(cart.getCartItem(block.variantId)).toBeUndefined();
    expect(cart.catalogSource).toBe("local");
    await vi.waitFor(() => {
      const stored = mocks.set.mock.lastCall?.[1] ?? "";
      expect(JSON.parse(stored)).toMatchObject({
        version: 1,
        items: [{ product: { variantId: pack.variantId }, quantity: 2 }],
      });
      expect(stored).not.toContain("price");
    });
  } finally {
    stopObserving();
    stopWatching();
    queryClient.clear();
  }
});

it("сохраняет количество неоднозначных и исчезнувших позиций для повторного выбора", async () => {
  readStoredCart(
    JSON.stringify([
      {
        product: { id: pack.productId, name: pack.name, price: 5 },
        quantity: 3,
      },
      {
        product: {
          id: "old_0",
          originalId: pack.productId,
          name: "Старое название",
        },
        quantity: 4,
      },
    ]),
  );
  const { cart } = makeCart();
  cart.syncCatalogAndNotify(local);
  await cart.loadStore();

  expect(
    cart.items.map((item) => [item.quantity, cart.getItemAvailability(item)]),
  ).toEqual([
    [3, "needs-selection"],
    [4, "needs-selection"],
  ]);
  expect(cart.hasAvailableItems).toBe(false);
});

it("сопоставляет старый ID без originalId только с единственным предложением", async () => {
  readStoredCart(
    JSON.stringify([
      { product: { id: pack.productId, name: pack.name }, quantity: 5 },
    ]),
  );
  const { cart } = makeCart();
  await cart.loadStore();
  cart.syncCatalogAndNotify({ ...local, products: [pack] });

  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(5);
});

it("сохраняет старую позицию для повторного выбора, если её ID переиспользован", async () => {
  readStoredCart(
    JSON.stringify([
      { product: { id: pack.productId, name: pack.name }, quantity: 5 },
    ]),
  );
  const { cart } = makeCart();
  await cart.loadStore();
  cart.syncCatalogAndNotify({ ...local, products: [block] });

  expect(cart.getCartItem(block.variantId)).toBeUndefined();
  expect(cart.items[0]?.quantity).toBe(5);
  expect(cart.getItemAvailability(cart.items[0])).toBe("needs-selection");
});

it.each(["{", '{"version":99,"items":[]}'])(
  "не перезаписывает нечитаемую корзину %s",
  async (raw) => {
    readStoredCart(raw);
    const { cart } = makeCart();
    await cart.loadStore();

    expect(cart.isInitialized).toBe(false);
    expect(cart.storageError).not.toBeNull();
    expect(mocks.set).not.toHaveBeenCalled();

    readStoredCart(JSON.stringify([oldPack]));
    await cart.loadStore();
    expect(cart.items[0]?.quantity).toBe(2);
  },
);

it("сохраняет порядок записей, если перенос завершён во время старой записи в хранилище", async () => {
  const firstWrite = Promise.withResolvers<void>();
  mocks.set.mockReturnValueOnce(firstWrite.promise);
  const { cart } = makeCart();
  await cart.loadStore();
  await vi.waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(1));

  cart.syncCatalogAndNotify(local);
  cart.setQuantity(pack.variantId, 6);
  expect(mocks.set).toHaveBeenCalledTimes(1);
  firstWrite.resolve();

  await vi.waitFor(() => {
    const stored = mocks.set.mock.lastCall?.[1] ?? "";
    expect(JSON.parse(stored)).toMatchObject({
      version: 1,
      items: [{ product: { variantId: pack.variantId }, quantity: 6 }],
    });
  });
});

it("не блокирует корзину при отказе хранилища истории", async () => {
  mocks.get.mockImplementation((key) =>
    key === ORDERS_STORAGE_KEY
      ? Promise.reject(new Error("История недоступна"))
      : Promise.resolve({ value: JSON.stringify([oldPack]) }),
  );
  const { cart } = makeCart();
  await cart.loadStore();

  expect(cart.canModify).toBe(true);
  expect(cart.items[0]?.quantity).toBe(2);
  expect(mocks.set).not.toHaveBeenCalledWith(
    ORDERS_STORAGE_KEY,
    expect.any(String),
  );
});

it("игнорирует повторную загрузку, пока хранилище отвечает", async () => {
  const read = Promise.withResolvers<{ value: string | null }>();
  mocks.get.mockReturnValueOnce(read.promise);
  const { cart } = makeCart();

  const loading = cart.loadStore();
  await cart.loadStore();
  expect(mocks.get).toHaveBeenCalledTimes(1);
  expect(mocks.set).not.toHaveBeenCalled();

  read.resolve({ value: JSON.stringify([oldPack]) });
  await loading;
  expect(cart.items[0]?.quantity).toBe(2);
});

it("сохраняет подтверждённые цены и количество на резерве и сверяет их после восстановления", async () => {
  const { cart, refresh } = makeCart();
  await cart.loadStore();
  cart.syncCatalogAndNotify(local);
  refresh.mockResolvedValueOnce(reserve);

  cart.checkout();
  await vi.runAllTimersAsync();
  expect(cart.catalogSource).toBe("reserve");
  expect(cart.totalPriceMinor).toBe(42030);
  expect(cart.items[0]?.quantity).toBe(2);
  expect(cart.orderHistory).toEqual([]);

  refresh.mockResolvedValueOnce({
    ...local,
    products: [{ ...pack, unitPriceMinor: 21020 }, block],
  });
  await cart.refreshAvailability();
  expect(cart.totalPriceMinor).toBe(42040);
  expect(cart.orderHistory).toEqual([]);
});

it("восстанавливает версию корзины после перезапуска только с подтверждённой ценой", async () => {
  const first = makeCart().cart;
  await first.loadStore();
  first.syncCatalogAndNotify(local);
  await vi.waitFor(() =>
    expect(mocks.set.mock.lastCall?.[1]).toContain(pack.variantId),
  );

  readStoredCart(mocks.set.mock.lastCall?.[1] ?? null);
  const second = makeCart().cart;
  second.syncCatalogAndNotify(reserve);
  await second.loadStore();
  expect(second.getCartItem(pack.variantId)?.quantity).toBe(2);
  expect(second.totalPriceMinor).toBe(0);

  second.syncCatalogAndNotify(local);
  expect(second.totalPriceMinor).toBe(42030);
});

it("исключает удаляемый вариант из оформления и сохраняет копейки у оставшегося", async () => {
  const { cart } = makeCart();
  await cart.loadStore();
  cart.syncCatalogAndNotify(local);
  cart.addToCart(block);
  await vi.runAllTimersAsync();

  cart.removeFromCart(block.variantId);
  expect(cart.items.map(cartItemKey)).toEqual([pack.variantId]);
  expect(cart.displayedItems).toHaveLength(2);

  cart.checkout();
  await vi.runAllTimersAsync();
  expect(cart.orderHistory[0]).toMatchObject({
    items: [{ product: { id: pack.variantId }, quantity: 2 }],
    totalPrice: 420.3,
  });
});

it("завершает анимацию удаления и восстанавливает прежнее количество по ключу варианта", async () => {
  const { cart } = makeCart();
  await cart.loadStore();
  cart.syncCatalogAndNotify(local);
  cart.removeFromCart(pack.variantId);

  await vi.advanceTimersByTimeAsync(399);
  expect(cart.items).toHaveLength(0);
  expect(cart.displayedItems).toHaveLength(1);

  await vi.advanceTimersByTimeAsync(1);
  expect(cart.displayedItems).toHaveLength(0);
  mocks.toast.mock.lastCall?.[0].action?.();

  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(2);
});
