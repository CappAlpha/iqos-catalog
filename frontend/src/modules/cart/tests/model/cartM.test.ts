import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  type fetchCatalogAvailability,
  type TCatalogAvailability,
  type TProduct,
} from "@/modules/catalog";
import { ApiError } from "@/shared/api";
import type { showToast } from "@/shared/lib/showToast";

import type { TCreateOrder } from "../../features/api/createOrder";
import { cartItemKey } from "../../features/lib/cart-catalog.util";
import { CartStorage } from "../../features/lib/cart-storage";
import type { withCartLock } from "../../features/lib/getStorage";
import { CartM } from "../../features/model/cartM";
import { CART_STORAGE_KEY } from "../../features/model/constants";
import type { TCartItem, TOrderReceipt } from "../../features/model/types";

const mocks = vi.hoisted(() => ({
  get: vi.fn<(key: string) => Promise<{ value: string | null }>>(),
  set: vi.fn<(key: string, value: string) => Promise<void>>(),
  toast: vi.fn<typeof showToast>(),
  send: vi.fn<TCreateOrder>(),
}));

vi.mock("../../features/lib/getStorage", async (importOriginal) => ({
  ...(await importOriginal<{ withCartLock: typeof withCartLock }>()),
  storage: mocks,
}));
vi.mock("@/shared/lib/showToast", () => ({
  showToast: mocks.toast,
}));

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
const local: TCatalogAvailability = {
  products: [block, pack],
  source: "local",
  canCheckout: true,
  fetchedAt: 1,
  catalogVersion: "c1_test",
};
const reserve: TCatalogAvailability = {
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
const origin = "https://api.example.test";
const receipt = { id: "server-order", totalPriceMinor: 42030 };
let savedCart: string | null;

const readStoredCart = (value: string | null) => {
  savedCart = value;
};

const makeCart = (stand: string = origin) => {
  const refresh = vi
    .fn<typeof fetchCatalogAvailability>()
    .mockImplementation(({ variantIds, productIds }) =>
      Promise.resolve({
        ...local,
        products: local.products.filter(
          ({ variantId, productId }) =>
            variantIds.includes(variantId) || productIds.includes(productId),
        ),
      }),
    );
  const store = new CartStorage(stand);
  const cart = new CartM(refresh, store);
  const signIn = async (ownerId = "owner-a") => {
    cart.setOwner(ownerId, mocks.send);
    await vi.waitFor(() => {
      expect(cart.isInitialized).toBe(true);
      expect(cart.isLoadingStorage).toBe(false);
    });
  };
  return { cart, refresh, signIn, store };
};

const makeCartPair = async (items: TCartItem[], guest: TCartItem[] = []) => {
  const first = makeCart();
  const second = makeCart();
  await first.store.access("owner-a", () => ({
    cart: { items, attempt: null },
    guest,
  }));
  await first.signIn();
  await second.signIn();
  return { first, second };
};

const holdNextCartWrite = () => {
  const started = Promise.withResolvers<void>();
  const write = Promise.withResolvers<void>();
  mocks.set.mockImplementationOnce(async (_key, value) => {
    started.resolve();
    await write.promise;
    readStoredCart(value);
  });
  return { started: started.promise, release: write.resolve };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  readStoredCart(JSON.stringify([oldPack]));
  mocks.get.mockImplementation((key) =>
    Promise.resolve({ value: key === CART_STORAGE_KEY ? savedCart : null }),
  );
  mocks.set.mockImplementation((key, value) => {
    if (key === CART_STORAGE_KEY) savedCart = value;
    return Promise.resolve();
  });
  mocks.send.mockResolvedValue(receipt);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("сверяет корзину по исходному ID и полному названию при прямом открытии", async () => {
  const { cart, refresh } = makeCart();
  await cart.loadStore();

  expect(cart.totalPriceMinor).toBe(42030);
  expect(refresh).toHaveBeenCalledExactlyOnceWith(
    { variantIds: [], productIds: [pack.productId] },
    expect.any(AbortSignal),
    false,
  );
  expect(cart.getCartItem(pack.variantId)).toMatchObject({
    quantity: 2,
    product: { name: pack.name },
  });
  expect(cart.getCartItem(block.variantId)).toBeUndefined();
  expect(cart.catalogSource).toBe("local");
  await vi.waitFor(() => {
    const stored = mocks.set.mock.lastCall?.[1] ?? "";
    expect(JSON.parse(stored)).toMatchObject({
      version: 2,
      stands: {
        [origin]: {
          guest: {
            items: [{ product: { variantId: pack.variantId }, quantity: 2 }],
          },
        },
      },
    });
    expect(stored).not.toContain("price");
  });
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
  await cart.loadStore();

  expect(
    cart.items.map((item) => [item.quantity, cart.getItemAvailability(item)]),
  ).toEqual([
    [3, "needs-selection"],
    [4, "needs-selection"],
  ]);
  expect(cart.hasAvailableItems).toBe(false);
});

it("перепроверяет старый ID из другой вкладки, если раньше был запрошен только один вариант", async () => {
  readStoredCart(
    JSON.stringify({ version: 1, items: [{ product: pack, quantity: 1 }] }),
  );
  const { cart, refresh } = makeCart();
  await cart.loadStore();
  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(1);

  readStoredCart(
    JSON.stringify([
      { product: { id: pack.productId, name: pack.name }, quantity: 3 },
    ]),
  );
  await cart.onStorageChange({ key: CART_STORAGE_KEY });

  expect(refresh).toHaveBeenLastCalledWith(
    { variantIds: [], productIds: [pack.productId] },
    expect.any(AbortSignal),
    false,
  );
  expect(cart.getCartItem(pack.variantId)).toBeUndefined();
  expect(cart.items[0]?.quantity).toBe(3);
  expect(cart.getItemAvailability(cart.items[0])).toBe("needs-selection");
});

it("просит выбрать вариант заново только после ответа каталога по этой позиции", async () => {
  readStoredCart(
    JSON.stringify({ version: 1, items: [{ product: pack, quantity: 1 }] }),
  );
  const { cart, refresh } = makeCart();
  await cart.loadStore();

  refresh.mockRejectedValueOnce(new Error("Catalog is offline"));
  readStoredCart(
    JSON.stringify({ version: 1, items: [{ product: block, quantity: 1 }] }),
  );
  await cart.onStorageChange({ key: CART_STORAGE_KEY });

  expect(cart.getItemAvailability(cart.items[0])).toBe("unconfirmed");

  refresh.mockResolvedValueOnce({ ...local, products: [] });
  await cart.refreshAvailability();

  expect(cart.getItemAvailability(cart.items[0])).toBe("needs-selection");
});

it("сопоставляет старый ID без originalId только с единственным предложением", async () => {
  readStoredCart(
    JSON.stringify([
      { product: { id: pack.productId, name: pack.name }, quantity: 5 },
    ]),
  );
  const { cart, refresh } = makeCart();
  refresh.mockResolvedValueOnce({ ...local, products: [pack] });
  await cart.loadStore();

  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(5);
});

it("сохраняет старую позицию для повторного выбора, если её ID переиспользован", async () => {
  readStoredCart(
    JSON.stringify([
      { product: { id: pack.productId, name: pack.name }, quantity: 5 },
    ]),
  );
  const { cart, refresh } = makeCart();
  refresh.mockResolvedValueOnce({ ...local, products: [block] });
  await cart.loadStore();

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

it("сохраняет более позднее изменение количества после медленной записи", async () => {
  const firstWrite = Promise.withResolvers<void>();
  mocks.set.mockImplementationOnce(async (_key, value) => {
    await firstWrite.promise;
    savedCart = value;
  });
  const { cart } = makeCart();
  await cart.loadStore();
  await vi.waitFor(() => expect(mocks.set).toHaveBeenCalledTimes(1));

  cart.setQuantity(pack.variantId, 6);
  expect(mocks.set).toHaveBeenCalledTimes(1);
  firstWrite.resolve();

  await vi.waitFor(() => {
    const stored = mocks.set.mock.lastCall?.[1] ?? "";
    expect(JSON.parse(stored)).toMatchObject({
      version: 2,
      stands: {
        [origin]: {
          guest: {
            items: [{ product: { variantId: pack.variantId }, quantity: 6 }],
          },
        },
      },
    });
  });
});

it("не обращается к старой локальной истории при загрузке корзины", async () => {
  mocks.get.mockImplementation((key) =>
    key === "iqos_orders"
      ? Promise.reject(new Error("История недоступна"))
      : Promise.resolve({ value: JSON.stringify([oldPack]) }),
  );
  const { cart } = makeCart();
  await cart.loadStore();

  expect(cart.canModify).toBe(true);
  expect(cart.items[0]?.quantity).toBe(2);
  expect(mocks.get).not.toHaveBeenCalledWith("iqos_orders");
  expect(mocks.set).not.toHaveBeenCalledWith("iqos_orders", expect.any(String));
});

it("игнорирует повторную загрузку, пока хранилище отвечает", async () => {
  const read = Promise.withResolvers<{ value: string | null }>();
  mocks.get.mockReturnValueOnce(read.promise);
  const { cart } = makeCart();

  const loading = cart.loadStore();
  await cart.loadStore();
  await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));
  expect(mocks.get).toHaveBeenCalledTimes(1);
  expect(mocks.set).not.toHaveBeenCalled();

  read.resolve({ value: JSON.stringify([oldPack]) });
  await loading;
  expect(cart.items[0]?.quantity).toBe(2);
});

it("сохраняет подтверждённые цены и количество на резерве и сверяет их после восстановления", async () => {
  const { cart, refresh } = makeCart();
  await cart.loadStore();
  refresh.mockResolvedValueOnce(reserve);

  await cart.refreshAvailability();
  expect(cart.catalogSource).toBe("reserve");
  expect(cart.totalPriceMinor).toBe(42030);
  expect(cart.items[0]?.quantity).toBe(2);
  expect(mocks.send).not.toHaveBeenCalled();

  refresh.mockResolvedValueOnce({
    ...local,
    products: [{ ...pack, unitPriceMinor: 21020 }, block],
  });
  await cart.refreshAvailability();
  expect(cart.totalPriceMinor).toBe(42040);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("восстанавливает версию корзины после перезапуска только с подтверждённой ценой", async () => {
  const first = makeCart().cart;
  await first.loadStore();
  await vi.waitFor(() =>
    expect(mocks.set.mock.lastCall?.[1]).toContain(pack.variantId),
  );

  readStoredCart(mocks.set.mock.lastCall?.[1] ?? null);
  const { cart: second, refresh } = makeCart();
  refresh.mockResolvedValueOnce(reserve);
  await second.loadStore();
  expect(second.getCartItem(pack.variantId)?.quantity).toBe(2);
  expect(second.totalPriceMinor).toBe(0);

  await second.refreshAvailability();
  expect(second.totalPriceMinor).toBe(42030);
});

it("исключает удаляемый вариант из оформления и сохраняет копейки у оставшегося", async () => {
  const { cart, signIn } = makeCart();
  await signIn();
  await cart.transferGuestItems();
  cart.addToCart(block);
  await vi.runAllTimersAsync();

  cart.removeFromCart(block.variantId);
  expect(cart.items.map(cartItemKey)).toEqual([pack.variantId]);
  expect(cart.displayedItems).toHaveLength(2);

  await cart.checkout();
  await vi.runAllTimersAsync();
  expect(mocks.send).toHaveBeenCalledOnce();
  const [ownerId, request, signal] = mocks.send.mock.calls[0];
  expect(ownerId).toBe("owner-a");
  expect(request.requestId).toMatch(/^[a-f0-9-]{36}$/u);
  expect(request.catalogVersion).toBe(local.catalogVersion);
  expect(request.items).toEqual([{ variantId: pack.variantId, quantity: 2 }]);
  expect(signal).toBeInstanceOf(AbortSignal);
  expect(cart.recentOrderId).toBe(receipt.id);
  expect(cart.items).toHaveLength(0);
});

it("действие «Вернуть» из старого тоста не меняет корзину другого аккаунта", async () => {
  const { cart, signIn, store } = makeCart();
  await store.access("owner-a", () => ({
    cart: { items: [{ product: pack, quantity: 2 }], attempt: null },
    guest: [],
  }));
  await store.access("owner-b", () => ({
    cart: { items: [{ product: block, quantity: 1 }], attempt: null },
    guest: [],
  }));
  await signIn();

  cart.removeFromCart(pack.variantId);
  await vi.advanceTimersByTimeAsync(400);
  const notification = mocks.toast.mock.lastCall?.[0];
  expect(notification).toMatchObject({
    title: "Товар убран",
    buttonLabel: "Вернуть",
  });
  expect(notification?.action).toBeTypeOf("function");

  await signIn("owner-b");
  notification?.action?.();

  expect(cart.items.map(cartItemKey)).toEqual([block.variantId]);
  expect(cart.getCartItem(block.variantId)?.quantity).toBe(1);
});

it("ждёт нового подтверждения количества, сохранённого в другой вкладке", async () => {
  const { first, second } = await makeCartPair([
    { product: pack, quantity: 1 },
  ]);
  const write = holdNextCartWrite();
  second.cart.setQuantity(pack.variantId, 4);
  await write.started;
  first.cart.setQuantity(pack.variantId, 2);
  const confirmedTotal = first.cart.totalPriceMinor;

  const checkout = first.cart.checkout();
  write.release();
  await checkout;

  expect(confirmedTotal).toBe(42030);
  expect(mocks.send).not.toHaveBeenCalled();
  expect(first.cart.getCartItem(pack.variantId)?.quantity).toBe(4);
  expect(first.cart.totalPriceMinor).toBe(84060);
  expect((await first.store.access("owner-a")).cart.attempt).toBeNull();

  await first.cart.checkout();

  expect(mocks.send).toHaveBeenCalledOnce();
  expect(mocks.send.mock.lastCall?.[1].items).toEqual([
    { variantId: pack.variantId, quantity: 4 },
  ]);
});

it("ждёт нового подтверждения после удаления варианта в другой вкладке", async () => {
  const { first, second } = await makeCartPair([
    { product: pack, quantity: 1 },
    { product: block, quantity: 1 },
  ]);
  const write = holdNextCartWrite();
  second.cart.removeFromCart(block.variantId);
  await write.started;
  first.cart.setQuantity(block.variantId, 2);

  const checkout = first.cart.checkout();
  write.release();
  await checkout;

  expect(mocks.send).not.toHaveBeenCalled();
  expect(first.cart.items.map(cartItemKey)).toEqual([pack.variantId]);
  expect(first.cart.totalPriceMinor).toBe(21015);

  await first.cart.checkout();

  expect(mocks.send).toHaveBeenCalledOnce();
  expect(mocks.send.mock.lastCall?.[1].items).toEqual([
    { variantId: pack.variantId, quantity: 1 },
  ]);
});

it.each(["до", "во время", "после"])(
  "сверяет новую позицию при событии хранилища %s сверки состава",
  async (timing) => {
    const { first, second } = await makeCartPair([
      { product: pack, quantity: 2 },
    ]);
    second.cart.addToCart(block, { isFromCheckoutCatalog: true });
    await vi.waitFor(async () => {
      expect((await second.store.access("owner-a")).cart.items).toHaveLength(2);
    });

    const response = Promise.withResolvers<TCatalogAvailability>();
    first.refresh.mockReturnValueOnce(response.promise);
    const storageEvent = () =>
      first.cart.onStorageChange({ key: CART_STORAGE_KEY });
    const reconciliation =
      timing === "до" ? storageEvent() : first.cart.checkout();
    await vi.waitFor(() => {
      expect(first.cart.getCartItem(block.variantId)).toBeDefined();
      expect(first.cart.isCheckingAvailability).toBe(true);
    });
    expect(first.cart.canCheckout).toBe(false);
    if (timing === "во время") await storageEvent();
    response.resolve(local);
    await reconciliation;
    await vi.waitFor(() => expect(first.cart.canCheckout).toBe(true));
    if (timing === "после") await storageEvent();

    expect(first.cart.totalPriceMinor).toBe(242030);
    expect(first.refresh).toHaveBeenCalledTimes(2);
    expect(mocks.send).not.toHaveBeenCalled();
  },
);

it("после отказа автоматической сверки оставляет явный повтор для нового варианта", async () => {
  const { first } = await makeCartPair([{ product: pack, quantity: 2 }]);
  await first.store.access("owner-a", ({ cart, guest }) => ({
    cart: { ...cart, items: [...cart.items, { product: block, quantity: 1 }] },
    guest,
  }));
  first.refresh.mockRejectedValueOnce(new Error("Catalog is offline"));

  await first.cart.checkout();
  await vi.waitFor(() => expect(first.cart.hasCatalogError).toBe(true));

  expect(first.cart.hasUnconfirmedItems).toBe(true);
  expect(first.cart.canCheckout).toBe(false);
  expect(first.refresh).toHaveBeenCalledTimes(2);
  expect(mocks.send).not.toHaveBeenCalled();

  await first.cart.refreshAvailability();

  expect(first.cart.hasCatalogError).toBe(false);
  expect(first.cart.totalPriceMinor).toBe(242030);
  expect(first.cart.canCheckout).toBe(true);
});

it("после запоздавшей сверки принимает и проверяет более свежий состав корзины", async () => {
  const { first } = await makeCartPair([{ product: pack, quantity: 2 }]);
  const latestProduct = { ...block, variantId: `v1_${"3".repeat(64)}` };
  const oldResponse = Promise.withResolvers<TCatalogAvailability>();
  first.refresh.mockReturnValueOnce(oldResponse.promise).mockResolvedValueOnce({
    ...local,
    products: [latestProduct],
  });
  const writeItems = (items: TCartItem[]) =>
    first.store.access("owner-a", ({ guest }) => ({
      cart: { items, attempt: null },
      guest,
    }));
  const storageEvent = () =>
    first.cart.onStorageChange({ key: CART_STORAGE_KEY });
  await writeItems([{ product: block, quantity: 1 }]);
  await storageEvent();
  await vi.waitFor(() => expect(first.cart.isCheckingAvailability).toBe(true));

  await writeItems([{ product: latestProduct, quantity: 3 }]);
  await storageEvent();
  oldResponse.resolve({ ...local, products: [block] });

  await vi.waitFor(() => expect(first.cart.totalPriceMinor).toBe(600000));
  expect(first.cart.items.map(cartItemKey)).toEqual([latestProduct.variantId]);
  expect(first.refresh).toHaveBeenCalledTimes(3);
});

it.each([
  {
    packPrice: Number.MAX_SAFE_INTEGER,
    quantity: 1,
    blockPrice: 0,
    total: Number.MAX_SAFE_INTEGER,
  },
  { packPrice: 2 ** 52, quantity: 2, blockPrice: 0, total: null },
  {
    packPrice: Number.MAX_SAFE_INTEGER,
    quantity: 1,
    blockPrice: 1,
    total: null,
  },
  { packPrice: 2009, quantity: 3, blockPrice: 0, total: 6027 },
])(
  "проверяет суммы $packPrice × $quantity + $blockPrice без потери копеек",
  async ({ packPrice, quantity, blockPrice, total }) => {
    const { cart, signIn, store, refresh } = makeCart();
    const items = [
      { product: pack, quantity },
      { product: block, quantity: 1 },
    ];
    refresh.mockResolvedValue({
      ...local,
      products: [
        { ...pack, unitPriceMinor: packPrice },
        { ...block, unitPriceMinor: blockPrice },
      ],
    });
    await store.access("owner-a", () => ({
      cart: { items, attempt: null },
      guest: [],
    }));
    await signIn();

    expect(cart.totalPriceMinor).toBe(total);
    expect(cart.canCheckout).toBe(total !== null);
    expect(cart.canModify).toBe(true);
    if (total === null) expect(cart.checkoutLimitMessage).toContain("сумма");

    await cart.checkout();

    expect(mocks.send).toHaveBeenCalledTimes(total === null ? 0 : 1);
    if (total === null) {
      if (quantity > 1) cart.setQuantity(pack.variantId, 1);
      else cart.removeFromCart(block.variantId);

      expect(cart.totalPriceMinor).toBe(packPrice);
      expect(cart.canCheckout).toBe(true);
    }
  },
);

it.each([
  { navigator: {}, capability: "без Web Locks" },
  { navigator: { locks: {} }, capability: "без метода Web Locks request" },
])(
  "$capability не отправляет заказ из двух вкладок и сохраняет гостевую корзину",
  async ({ navigator }) => {
    vi.stubGlobal("navigator", navigator);
    const { first, second } = await makeCartPair([
      { product: pack, quantity: 1 },
    ]);
    const guest = makeCart().cart;
    await guest.loadStore();

    await Promise.all([first.cart.checkout(), second.cart.checkout()]);
    guest.addToCart(block, { isFromCheckoutCatalog: true });

    expect(first.cart.canCheckout).toBe(false);
    expect(second.cart.canCheckout).toBe(false);
    expect(mocks.send).not.toHaveBeenCalled();
    expect((await first.store.access("owner-a")).cart.attempt).toBeNull();
    await vi.waitFor(async () => {
      expect((await first.store.access(null)).cart.items).toHaveLength(1);
    });
  },
);

it("сохраняет прежнюю попытку, если в браузере больше нет Web Locks", async () => {
  const { first, second } = await makeCartPair([
    { product: pack, quantity: 1 },
  ]);
  mocks.send.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));
  await first.cart.checkout();
  const sent = mocks.send.mock.lastCall?.[1];

  vi.stubGlobal("navigator", {});
  await second.cart.onStorageChange({ key: CART_STORAGE_KEY });
  await second.cart.checkout();

  expect(second.cart.canResumeCheckout).toBe(false);
  expect(mocks.send).toHaveBeenCalledOnce();
  expect((await second.store.access("owner-a")).cart.attempt?.request).toEqual(
    sent,
  );
});

it("оформляет своё изменение количества с первого клика после записи", async () => {
  const { first } = await makeCartPair([{ product: pack, quantity: 1 }]);
  const write = holdNextCartWrite();
  first.cart.setQuantity(pack.variantId, 2);
  await write.started;

  const checkout = first.cart.checkout();
  const sendsBeforeWrite = mocks.send.mock.calls.length;
  write.release();
  await checkout;

  expect(sendsBeforeWrite).toBe(0);
  expect(mocks.send).toHaveBeenCalledOnce();
  expect(mocks.send.mock.lastCall?.[1].items).toEqual([
    { variantId: pack.variantId, quantity: 2 },
  ]);
});

it("ждёт нового подтверждения при изменении цены во время проверки", async () => {
  const { cart, signIn, refresh } = makeCart();
  await signIn();
  await cart.transferGuestItems();
  const changed: TCatalogAvailability = {
    ...local,
    catalogVersion: "new-version",
    products: [{ ...pack, unitPriceMinor: 23025 }, block],
  };
  refresh.mockResolvedValue(changed);

  await cart.checkout();

  expect(mocks.send).not.toHaveBeenCalled();
  expect(cart.totalPriceMinor).toBe(46050);
  expect(cart.changedVariantIds.has(pack.variantId)).toBe(true);

  mocks.send.mockResolvedValue({ ...receipt, totalPriceMinor: 46050 });
  await cart.checkout();
  expect(mocks.send.mock.lastCall?.[1].catalogVersion).toBe("new-version");
});

it("после конфликта на сервере оставляет товары и начинает подтверждённую покупку с новым UUID", async () => {
  const { cart, signIn, refresh } = makeCart();
  await signIn();
  await cart.transferGuestItems();
  mocks.send.mockRejectedValueOnce(new ApiError("CATALOG_CHANGED", 409));
  refresh.mockResolvedValueOnce(local).mockResolvedValue({
    ...local,
    catalogVersion: "latest",
    products: [{ ...pack, unitPriceMinor: 23025 }, block],
  });

  await cart.checkout();
  const first = mocks.send.mock.lastCall?.[1];
  expect(cart.pendingAttempt).toBeNull();
  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(2);
  expect(cart.changedVariantIds.has(pack.variantId)).toBe(true);
  expect(mocks.send).toHaveBeenCalledOnce();

  await cart.checkout();
  expect(mocks.send.mock.lastCall?.[1]).toMatchObject({
    catalogVersion: "latest",
  });
  expect(mocks.send.mock.lastCall?.[1].requestId).not.toBe(first?.requestId);
});

it("сохраняет попытку до отправки и повторяет прежнее тело только у владельца на том же стенде", async () => {
  const first = makeCart();
  await first.signIn();
  await first.cart.transferGuestItems();
  first.cart.addToCart(block, { isFromCheckoutCatalog: true });
  mocks.send.mockImplementationOnce(async (ownerId, request) => {
    expect((await first.store.access(ownerId)).cart.attempt?.request).toEqual(
      request,
    );
    throw new ApiError("NETWORK_UNCERTAIN");
  });
  await first.cart.checkout();
  const sent = mocks.send.mock.lastCall?.[1];
  expect(first.cart.pendingAttempt?.request).toEqual(sent);

  const reopened = makeCart();
  await reopened.signIn("owner-b");
  expect(reopened.cart.pendingAttempt).toBeNull();
  expect(reopened.cart.items).toHaveLength(0);
  await reopened.cart.checkout();
  const otherStand = makeCart("https://other.example.test");
  await otherStand.signIn();
  expect(otherStand.cart.pendingAttempt).toBeNull();
  expect(mocks.send).toHaveBeenCalledOnce();

  reopened.refresh.mockResolvedValue(reserve);
  await reopened.signIn();
  expect(reopened.cart.pendingAttempt?.request).toEqual(sent);
  expect(reopened.cart.uniqueItemsCount).toBe(2);
  expect(reopened.cart.totalItems).toBe(3);
  expect(reopened.cart.totalPriceMinor).toBeNull();
  expect(reopened.cart.canResumeCheckout).toBe(true);
  expect(mocks.send).toHaveBeenCalledOnce();
  await reopened.cart.checkout();
  expect(mocks.send.mock.lastCall?.[1]).toEqual(sent);
  expect(reopened.cart.recentOrderId).toBe(receipt.id);
  expect((await reopened.store.access("owner-a")).cart.items).toEqual([]);
});

it.each(["CATALOG_UNAVAILABLE", "CHECKOUT_UNAVAILABLE"] as const)(
  "сохраняет неопределённую попытку после %s на повторе",
  async (code) => {
    const first = makeCart();
    await first.signIn();
    await first.cart.transferGuestItems();
    mocks.send
      .mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"))
      .mockRejectedValueOnce(new ApiError(code, 503));

    await first.cart.checkout();
    const request = mocks.send.mock.lastCall?.[1];
    await first.cart.checkout();

    expect(mocks.send.mock.lastCall?.[1]).toEqual(request);
    expect(first.cart.canResumeCheckout).toBe(true);
    expect(first.cart.canCheckout).toBe(false);
    expect(first.cart.getCartItem(pack.variantId)?.quantity).toBe(2);

    const reopened = makeCart();
    await reopened.signIn();
    await reopened.cart.checkout();

    expect(request?.requestId).toBeDefined();
    expect(mocks.send.mock.lastCall?.[1]).toEqual(request);
    expect(reopened.cart.recentOrderId).toBe(receipt.id);
    expect((await reopened.store.access("owner-a")).cart).toEqual({
      items: [],
      attempt: null,
    });
  },
);

it.each(["CATALOG_UNAVAILABLE", "CHECKOUT_UNAVAILABLE"] as const)(
  "после %s на первой отправке оставляет корзину доступной",
  async (code) => {
    const { cart, signIn } = makeCart();
    await signIn();
    await cart.transferGuestItems();
    mocks.send.mockRejectedValueOnce(new ApiError(code, 503));

    await cart.checkout();

    expect(mocks.send).toHaveBeenCalledOnce();
    expect(cart.pendingAttempt).toBeNull();
    expect(cart.canCheckout).toBe(true);
    expect(cart.getCartItem(pack.variantId)?.quantity).toBe(2);
  },
);

it("отправляет заказ только после подтверждения записи корзины с попыткой", async () => {
  const { cart, signIn, store } = makeCart();
  await signIn();
  await cart.transferGuestItems();
  const write = holdNextCartWrite();
  mocks.send.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));

  const checkout = cart.checkout();
  await write.started;
  expect(mocks.send).not.toHaveBeenCalled();
  write.release();
  await checkout;

  const { cart: saved } = await store.access("owner-a");
  expect(mocks.send).toHaveBeenCalledOnce();
  expect(saved.attempt?.request).toEqual(mocks.send.mock.lastCall?.[1]);
  expect(saved.items).toMatchObject([{ quantity: 2 }]);
});

it("блокирует отправку при ошибке записи попытки и повторяет только запись после успеха сервера", async () => {
  const { cart, signIn, store } = makeCart();
  await signIn();
  await cart.transferGuestItems();
  mocks.set.mockRejectedValueOnce(new Error("quota"));

  await cart.checkout();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(cart.pendingAttempt).toBeNull();
  expect(cart.items).toHaveLength(1);

  mocks.send.mockImplementationOnce(() => {
    mocks.set.mockRejectedValueOnce(new Error("quota"));
    return Promise.resolve(receipt);
  });
  await cart.checkout();
  expect(cart.needsCheckoutSync).toBe(true);
  expect((await store.access("owner-a")).cart.attempt).not.toBeNull();

  await cart.checkout();
  expect(mocks.send).toHaveBeenCalledOnce();
  expect(cart.needsCheckoutSync).toBe(false);
  expect((await store.access("owner-a")).cart.items).toEqual([]);
});

it("при смене владельца отменяет запрос и игнорирует запоздалый результат", async () => {
  const { cart, signIn, store } = makeCart();
  await signIn();
  await cart.transferGuestItems();
  const reply = Promise.withResolvers<TOrderReceipt>();
  mocks.send.mockReturnValueOnce(reply.promise);
  const checkout = cart.checkout();
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
  const signal = mocks.send.mock.lastCall?.[2];

  await signIn("owner-b");
  cart.addToCart(block);
  reply.resolve(receipt);
  await checkout;

  expect(signal?.aborted).toBe(true);
  expect(cart.items.map(cartItemKey)).toEqual([block.variantId]);
  expect(cart.recentOrderId).toBeNull();
  expect((await store.access("owner-a")).cart.attempt).not.toBeNull();
});

it("сохраняет недоступные и добавленные позиции, вычитая только отправленное количество", async () => {
  const { cart, signIn, refresh, store } = makeCart();
  refresh.mockResolvedValue({
    ...local,
    products: [pack, { ...block, available: false }],
  });
  await signIn();
  await cart.transferGuestItems();
  cart.addToCart(block);
  mocks.send.mockImplementationOnce(async (ownerId) => {
    await store.access(ownerId, ({ cart, guest }) => ({
      guest,
      cart: {
        ...cart,
        items: cart.items.map((item) =>
          cartItemKey(item) === pack.variantId
            ? { ...item, quantity: 3 }
            : item,
        ),
      },
    }));
    return receipt;
  });

  await cart.checkout();
  await vi.runAllTimersAsync();
  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(1);
  expect(cart.getCartItem(block.variantId)?.quantity).toBe(1);
  expect(cart.pendingAttempt).toBeNull();
});

it("при отказе в праве прекращает повтор и сохраняет действующий аккаунт и товары", async () => {
  const { cart, signIn } = makeCart();
  await signIn();
  await cart.transferGuestItems();
  mocks.send.mockRejectedValueOnce(new ApiError("PERMISSION_DENIED", 403));

  await cart.checkout();
  await cart.checkout();

  expect(cart.ownerId).toBe("owner-a");
  expect(cart.isCheckoutDenied).toBe(true);
  expect(cart.pendingAttempt).toBeNull();
  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(2);
  expect(mocks.send).toHaveBeenCalledOnce();
});

it("пересчитывает перенос после изменения личной корзины в другой вкладке", async () => {
  const item = { product: pack, quantity: 1 };
  const { first, second } = await makeCartPair([item], [item]);
  const write = holdNextCartWrite();
  second.cart.setQuantity(pack.variantId, 4);
  await write.started;
  first.cart.setQuantity(pack.variantId, 2);
  const confirmedQuantity = first.cart.guestTransfer?.overlaps[0]?.quantity;

  const transfer = first.cart.transferGuestItems();
  write.release();
  await transfer;

  expect(confirmedQuantity).toBe(3);
  const latest = await first.store.access("owner-a");
  expect(latest.cart.items[0]?.quantity).toBe(4);
  expect(latest.guest[0]?.quantity).toBe(1);
  expect(first.cart.guestTransfer?.overlaps[0]?.quantity).toBe(5);

  await first.cart.transferGuestItems();

  const merged = await first.store.access("owner-a");
  expect(merged.cart.items[0]?.quantity).toBe(5);
  expect(merged.guest).toEqual([]);
});

it.each([
  { guestQuantity: 3, total: 4, exceedsLimit: false },
  { guestQuantity: 998, total: 999, exceedsLimit: false },
  { guestQuantity: 999, total: 1000, exceedsLimit: true },
])(
  "пересчитывает перенос после изменения гостевого количества на $guestQuantity",
  async ({ guestQuantity, total, exceedsLimit }) => {
    const item = { product: pack, quantity: 1 };
    const { first } = await makeCartPair([item], [item]);
    const guest = makeCart().cart;
    await guest.loadStore();
    const write = holdNextCartWrite();
    guest.setQuantity(pack.variantId, guestQuantity);
    await write.started;

    const transfer = first.cart.transferGuestItems();
    write.release();
    await transfer;

    const latest = await first.store.access("owner-a");
    expect(latest.cart.items[0]?.quantity).toBe(1);
    expect(latest.guest[0]?.quantity).toBe(guestQuantity);
    expect(first.cart.guestTransfer?.overlaps[0]?.quantity).toBe(total);
    expect(first.cart.guestTransfer?.exceedsLimit).toBe(exceedsLimit);

    await first.cart.transferGuestItems();

    const updated = await first.store.access("owner-a");
    expect(updated.cart.items[0]?.quantity).toBe(exceedsLimit ? 1 : total);
    expect(updated.guest.map(({ quantity }) => quantity)).toEqual(
      exceedsLimit ? [guestQuantity] : [],
    );
  },
);

it("переносит товары с первого подтверждения после своего изменения количества", async () => {
  const item = { product: pack, quantity: 1 };
  const { first } = await makeCartPair([item], [item]);
  const write = holdNextCartWrite();
  first.cart.setQuantity(pack.variantId, 2);
  await write.started;

  const transfer = first.cart.transferGuestItems();
  write.release();
  await transfer;

  const updated = await first.store.access("owner-a");
  expect(updated.cart.items[0]?.quantity).toBe(3);
  expect(updated.guest).toEqual([]);
});

it("при отказе записи сохраняет обе корзины и переносит товары один раз после повтора", async () => {
  const item = { product: pack, quantity: 1 };
  const { first } = await makeCartPair([item], [item]);
  mocks.set.mockRejectedValueOnce(new Error("quota"));

  await first.cart.transferGuestItems();

  const beforeRetry = await first.store.access("owner-a");
  expect(beforeRetry.cart.items[0]?.quantity).toBe(1);
  expect(beforeRetry.guest[0]?.quantity).toBe(1);
  expect(first.cart.guestTransfer?.overlaps[0]?.quantity).toBe(2);

  await first.cart.transferGuestItems();
  await first.cart.transferGuestItems();

  const updated = await first.store.access("owner-a");
  expect(updated.cart.items[0]?.quantity).toBe(2);
  expect(updated.guest).toEqual([]);
  expect(first.cart.guestTransfer).toBeNull();
});

it("в двух вкладках переносит гостевые товары и завершает повтор только один раз", async () => {
  const first = makeCart();
  const second = makeCart();
  await first.signIn();
  await second.signIn();
  await Promise.all([
    first.cart.transferGuestItems(),
    second.cart.transferGuestItems(),
  ]);
  expect((await first.store.access("owner-a")).cart.items[0]?.quantity).toBe(2);
  expect((await first.store.access(null)).cart.items).toHaveLength(0);

  mocks.send.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));
  await first.cart.checkout();
  await second.cart.onStorageChange({ key: CART_STORAGE_KEY });
  expect(second.cart.pendingAttempt).not.toBeNull();

  await Promise.all([first.cart.checkout(), second.cart.checkout()]);
  expect(mocks.send).toHaveBeenCalledTimes(2);
  expect((await first.store.access("owner-a")).cart).toEqual({
    items: [],
    attempt: null,
  });
});

it("завершает анимацию удаления и восстанавливает прежнее количество по ключу варианта", async () => {
  const { cart } = makeCart();
  await cart.loadStore();
  cart.removeFromCart(pack.variantId);

  await vi.advanceTimersByTimeAsync(399);
  expect(cart.items).toHaveLength(0);
  expect(cart.displayedItems).toHaveLength(1);

  await vi.advanceTimersByTimeAsync(1);
  expect(cart.displayedItems).toHaveLength(0);
  mocks.toast.mock.lastCall?.[0].action?.();

  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(2);
});

it("снова подтверждает цену при отмене удаления после сверки оставшихся товаров", async () => {
  const { cart } = makeCart();
  await cart.loadStore();
  cart.addToCart(block, { isFromCheckoutCatalog: true });
  await vi.runAllTimersAsync();
  cart.removeFromCart(pack.variantId);
  await vi.runAllTimersAsync();
  const undo = mocks.toast.mock.lastCall?.[0].action;
  await cart.refreshAvailability();

  undo?.();

  await vi.waitFor(() => expect(cart.totalPriceMinor).toBe(242030));
  expect(cart.getCartItem(pack.variantId)?.quantity).toBe(2);
});
