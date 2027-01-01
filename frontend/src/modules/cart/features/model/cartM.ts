import {
  compareShallow,
  computed,
  makeAutoObservable,
  observableRef,
  reaction,
  runInAction,
  toJS,
} from "mobx";

import {
  fetchCatalogAvailability,
  type TCatalogAvailability,
  type TCatalogLookup,
  type TProduct,
} from "@/modules/catalog";
import { safeApiError, type ApiError } from "@/shared/api";
import { API_ORIGIN } from "@/shared/config/env";
import { formatPriceMinor } from "@/shared/lib/formatPrice";
import { showToast } from "@/shared/lib/showToast";

import type { TCreateOrder } from "../api/createOrder";
import {
  cartItemKey,
  getCatalogLookup,
  matchCartProduct,
  toCartProduct,
  wasCartProductChecked,
  type ICartCatalog,
} from "../lib/cart-catalog.util";
import {
  CartStorage,
  isSameCartItems,
  isSameCartState,
} from "../lib/cart-storage";
import {
  CART_STORAGE_KEY,
  MAX_ORDER_ITEMS,
  MAX_ORDER_ITEM_QUANTITY,
} from "./constants";
import type {
  TCartItem,
  TCartState,
  TOrderAttempt,
  TOrderReceipt,
} from "./types";

type TGlobalActionType = "checkout" | "clear";
type TCartActionType = "add" | "inc" | "dec" | "remove";
type TItemAvailability =
  "available" | "unavailable" | "unconfirmed" | "needs-selection";

const CART_TRANSITION_MS = 400;
const UNDO_TRANSITION_MS = 600;

type TCartScope = {
  ownerId: string | null;
  send: TCreateOrder | null;
  controller: AbortController;
  stored: TCartState | null;
  editVersion: number;
};

const createScope = (
  ownerId: string | null,
  send: TCreateOrder | null,
): TCartScope => ({
  ownerId,
  send,
  controller: new AbortController(),
  stored: null,
  editVersion: 0,
});

type TResolvedCheckout = {
  attempt: TOrderAttempt;
  outcome: TOrderReceipt | ApiError;
};

export class CartM {
  displayedItems: TCartItem[] = [];
  guestItems: TCartItem[] = [];
  ownerId: string | null = null;
  pendingAttempt: TOrderAttempt | null = null;
  isInitialized = false;
  isLoadingStorage = false;
  storageError: string | null = null;
  catalogSource: TCatalogAvailability["source"] | null = null;
  catalogCanCheckout = false;
  private catalog: ICartCatalog | null = null;
  private needsSnapshotCatalogCheck = false;
  isCheckingAvailability = false;
  hasCatalogError = false;
  needsCatalogCheck = false;
  isWorking = false;
  isCheckoutDenied = false;
  needsCheckoutSync = false;
  hasDismissedGuestTransfer = false;
  recentOrderId: string | null = null;
  changedVariantIds: ReadonlySet<string> = new Set();

  activeTransitions = new Map<string, TCartActionType>();
  globalAction: TGlobalActionType | null = null;

  #globalTimer: ReturnType<typeof setTimeout> | null = null;
  readonly #itemTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #storageWriteQueue: Promise<void> = Promise.resolve();
  #needsStorageReconcile = false;
  #undoGeneration = 0;
  #scope = createScope(null, null);
  #checkoutResult: TResolvedCheckout | null = null;
  readonly #fetchAvailability: typeof fetchCatalogAvailability;
  readonly #storage: CartStorage;

  constructor(
    fetchAvailability: typeof fetchCatalogAvailability,
    cartStorage: CartStorage,
  ) {
    this.#fetchAvailability = fetchAvailability;
    this.#storage = cartStorage;

    makeAutoObservable<this, "catalog" | "needsSnapshotCatalogCheck">(
      this,
      {
        items: computed({ equals: compareShallow }),
        catalog: observableRef,
        needsSnapshotCatalogCheck: true,
      },
      { autoBind: true },
    );

    reaction(
      () => (this.canModify ? JSON.stringify(this.items) : null),
      (value) => {
        if (value !== null)
          this.persistItems(this.items.map((item) => toJS(item)));
      },
    );
    reaction(
      () => this.isInitialized && !this.isCartBusy,
      (canReconcile) => {
        if (canReconcile && this.#needsStorageReconcile) {
          void this.onStorageChange({ key: CART_STORAGE_KEY });
        }
      },
    );
    reaction(
      () =>
        this.needsSnapshotCatalogCheck &&
        !this.isCartBusy &&
        !this.pendingAttempt,
      (canCheck) => {
        if (!canCheck) return;
        this.needsSnapshotCatalogCheck = false;
        if (this.hasUnconfirmedStoredItems) void this.checkStoredAvailability();
      },
    );
  }

  private persistItems(items: TCartItem[]) {
    const scope = this.#scope;
    const version = scope.editVersion;
    this.#storageWriteQueue = this.#storageWriteQueue
      .then(async () => {
        const previous = scope.stored;
        const cart = { items, attempt: null };
        if (
          !previous ||
          version !== scope.editVersion ||
          isSameCartState(previous, cart)
        )
          return;

        const snapshot = await this.#storage.access(scope.ownerId, (latest) =>
          isSameCartState(previous, latest.cart) ? { ...latest, cart } : null,
        );
        if (snapshot.cart === cart) {
          scope.stored = cart;
        } else {
          scope.editVersion += 1;
          if (scope === this.#scope) {
            runInAction(() => this.applySnapshot(snapshot));
            showToast({
              title: "Корзина обновилась в другой вкладке",
              type: "warning",
            });
          }
        }
      })
      .catch(() => {
        if (scope === this.#scope)
          showToast({
            title: "Не удалось сохранить корзину",
            type: "error",
            description:
              "Изменения могут потеряться после закрытия приложения.",
          });
      });
  }

  private runGlobalTransition(
    action: TGlobalActionType,
    applyChange: () => void,
  ) {
    if (this.#globalTimer) clearTimeout(this.#globalTimer);

    this.#undoGeneration += 1;

    this.globalAction = action;

    this.#globalTimer = setTimeout(() => {
      runInAction(() => {
        applyChange();
        this.globalAction = null;
        this.#globalTimer = null;
      });
    }, CART_TRANSITION_MS);
  }

  private startItemTransition(
    productId: string,
    action: TCartActionType,
    {
      duration = CART_TRANSITION_MS,
      onComplete,
    }: { duration?: number; onComplete?: () => void } = {},
  ) {
    if (this.activeTransitions.get(productId) === "remove") {
      // Re-adding a product replaces the card that is still animating out.
      this.removeDisplayedItem(productId);
    }
    this.activeTransitions.set(productId, action);

    const currentTimer = this.#itemTimers.get(productId);
    if (currentTimer) clearTimeout(currentTimer);

    const timer = setTimeout(() => {
      runInAction(() => {
        if (action === "remove") this.removeDisplayedItem(productId);
        this.finishItemTransition(productId);
        onComplete?.();
      });
    }, duration);

    this.#itemTimers.set(productId, timer);
  }

  private finishItemTransition(key: string) {
    const timer = this.#itemTimers.get(key);
    if (timer) clearTimeout(timer);
    this.#itemTimers.delete(key);
    this.activeTransitions.delete(key);
  }

  private removeDisplayedItem(productId: string) {
    this.displayedItems = this.displayedItems.filter(
      (item) => cartItemKey(item) !== productId,
    );
  }

  setOwner = (ownerId: string | null, send: TCreateOrder | null) => {
    if (ownerId === this.ownerId) return;

    this.#scope.controller.abort();
    this.#scope = createScope(ownerId, send);
    this.#needsStorageReconcile = false;
    this.#checkoutResult = null;
    this.resetTransitions();
    this.ownerId = ownerId;
    this.displayedItems = [];
    this.guestItems = [];
    this.pendingAttempt = null;
    this.recentOrderId = null;
    this.changedVariantIds = new Set();
    this.isInitialized = false;
    this.isLoadingStorage = false;
    this.isCheckingAvailability = false;
    this.hasCatalogError = false;
    this.catalogCanCheckout = false;
    this.catalogSource = null;
    this.catalog = null;
    this.isWorking = false;
    this.isCheckoutDenied = false;
    this.needsCheckoutSync = false;
    this.hasDismissedGuestTransfer = false;
    this.needsCatalogCheck = ownerId !== null;
    this.needsSnapshotCatalogCheck = false;
    void this.loadStore();
  };

  private resetTransitions() {
    if (this.#globalTimer) clearTimeout(this.#globalTimer);
    this.#globalTimer = null;
    this.globalAction = null;
    for (const timer of this.#itemTimers.values()) clearTimeout(timer);
    this.#itemTimers.clear();
    this.activeTransitions.clear();
    this.#undoGeneration += 1;
  }

  private applySnapshot({
    cart,
    guest,
  }: Awaited<ReturnType<CartStorage["access"]>>) {
    this.#scope.stored = cart;
    this.resetTransitions();
    if (
      this.#checkoutResult &&
      this.#checkoutResult.attempt.request.requestId !==
        cart.attempt?.request.requestId
    ) {
      this.#checkoutResult = null;
      this.needsCheckoutSync = false;
    }
    this.pendingAttempt = cart.attempt;
    this.displayedItems = cart.items;
    this.guestItems = this.ownerId ? guest : [];
    this.syncItemsWithCatalog();
    if (this.isInitialized) this.scheduleSnapshotCatalogCheck();
  }

  loadStore = async () => {
    if (this.isInitialized || this.isLoadingStorage) return;

    const scope = this.#scope;
    this.isLoadingStorage = true;
    this.storageError = null;

    try {
      await this.#storageWriteQueue;
      const snapshot = await this.#storage.access(scope.ownerId);
      if (scope !== this.#scope) return;

      runInAction(() => {
        this.applySnapshot(snapshot);
        this.isInitialized = true;
      });

      await this.checkStoredAvailability();
    } catch {
      if (scope === this.#scope)
        runInAction(() => {
          this.storageError =
            "Не удалось загрузить корзину. Повторите попытку.";
        });
    } finally {
      if (scope === this.#scope)
        runInAction(() => {
          this.isLoadingStorage = false;
        });
    }
  };

  onStorageChange = async ({ key }: Pick<StorageEvent, "key">) => {
    if (key !== null && key !== CART_STORAGE_KEY) return;
    const scope = this.#scope;
    this.#needsStorageReconcile = true;
    if (!this.isInitialized || this.isCartBusy) return;
    try {
      await this.#storageWriteQueue;
      const snapshot = await this.#storage.access(scope.ownerId);
      if (scope !== this.#scope || this.isCartBusy) return;

      this.#needsStorageReconcile = false;
      runInAction(() => {
        if (scope.stored && !isSameCartState(scope.stored, snapshot.cart)) {
          scope.editVersion += 1;
          this.applySnapshot(snapshot);
        } else if (
          scope.ownerId &&
          !isSameCartItems(this.guestItems, snapshot.guest)
        ) {
          this.guestItems = snapshot.guest;
          this.scheduleSnapshotCatalogCheck();
        }
      });
    } catch {
      if (scope === this.#scope)
        showToast({
          title: "Не удалось обновить корзину из хранилища",
          type: "error",
        });
    }
  };

  private scheduleSnapshotCatalogCheck() {
    if (this.hasUnconfirmedStoredItems) this.needsSnapshotCatalogCheck = true;
  }

  get hasUnconfirmedItems() {
    return this.items.some(
      (item) => this.getItemAvailability(item) === "unconfirmed",
    );
  }

  get needsCatalogRefreshForCheckout() {
    return (
      !this.pendingAttempt &&
      (this.isReserveCatalog ||
        this.hasCatalogError ||
        this.needsCatalogCheck ||
        this.hasUnconfirmedItems)
    );
  }

  private get hasUnconfirmedStoredItems() {
    return (
      this.hasUnconfirmedItems ||
      this.guestItems.some(
        (item) => this.getItemAvailability(item) === "unconfirmed",
      )
    );
  }

  private get catalogLookup() {
    return getCatalogLookup([...this.items, ...this.guestItems]);
  }

  private applyCatalogAvailability(
    catalog: TCatalogAvailability,
    { variantIds, productIds }: TCatalogLookup,
  ) {
    this.catalogSource = catalog.source;
    this.catalogCanCheckout = catalog.canCheckout;
    if (this.isReserveCatalog) return;

    this.catalog = {
      products: new Map(
        catalog.products.map((product) => [product.variantId, product]),
      ),
      checkedVariantIds: new Set(variantIds),
      checkedProductIds: new Set(productIds),
    };
    this.syncItemsWithCatalog();
  }

  private notifyUnavailableItems = () => {
    const unavailableItems = this.items.filter(
      (item) => this.getItemAvailability(item) === "unavailable",
    );

    if (unavailableItems.length === 0) return;

    showToast({
      title: "Товар недоступен",
      type: "warning",
      description: unavailableItems
        .map(({ product }) => product.name)
        .join(", "),
    });
  };

  refreshAvailability = () => {
    if (this.isCartBusy) return false;
    return this.checkCatalog(this.#scope);
  };

  checkStoredAvailability = () => {
    if (
      !this.isInitialized ||
      this.isCartBusy ||
      this.pendingAttempt ||
      (this.isEmpty && this.guestItems.length === 0)
    )
      return false;

    return this.checkCatalog(this.#scope, false);
  };

  private async checkCatalog(scope: TCartScope, shouldRefresh = true) {
    this.isCheckingAvailability = true;
    const lookup = this.catalogLookup;
    const before = new Map(
      this.availableItems.map((item) => [
        cartItemKey(item),
        this.getItemPriceMinor(item),
      ]),
    );

    try {
      const catalog = await this.#fetchAvailability(
        lookup,
        scope.controller.signal,
        shouldRefresh,
      );
      if (scope !== this.#scope) return false;
      const hasChanges = runInAction(() => {
        this.hasCatalogError = false;
        this.applyCatalogAvailability(catalog, lookup);
        this.needsCatalogCheck = !catalog.canCheckout;
        if (!catalog.canCheckout) return false;
        if (shouldRefresh) return this.markCatalogChanges(before);

        this.notifyUnavailableItems();
        return false;
      });
      if (catalog.canCheckout) return { catalog, hasChanges };
      if (!shouldRefresh) return false;

      showToast({
        title: "Не удалось проверить наличие товаров",
        type: "warning",
        description:
          catalog.source === "reserve"
            ? "Доступен только резервный каталог. Повторите проверку позже."
            : "Оформление временно недоступно.",
      });
      return false;
    } catch {
      if (scope !== this.#scope) return false;
      runInAction(() => {
        this.needsCatalogCheck = true;
        this.hasCatalogError = true;
      });
      if (shouldRefresh)
        showToast({
          title: "Не удалось проверить наличие товаров",
          type: "error",
          description: "Оформление заказа временно недоступно",
        });
      return false;
    } finally {
      if (scope === this.#scope)
        runInAction(() => {
          this.isCheckingAvailability = false;
        });
    }
  }

  private syncItemsWithCatalog = () => {
    if (!this.catalog) return;

    const itemsByKey = this.combineItems(this.items);
    const items = Array.from(itemsByKey.values());
    const removing = this.displayedItems.filter((item) =>
      this.isRemoving(item),
    );
    for (const item of removing) {
      const key = cartItemKey(item);
      if (itemsByKey.has(key)) {
        // A legacy line can resolve to the variant whose old card is animating out.
        this.finishItemTransition(key);
      } else {
        items.splice(this.displayedItems.indexOf(item), 0, item);
      }
    }
    this.displayedItems = items;
  };

  private combineItems(items: TCartItem[]) {
    const itemsByKey = new Map<string, TCartItem>();
    for (const item of items) {
      const updated = this.syncItemWithCatalog(item);
      const key = cartItemKey(updated);
      const existing = itemsByKey.get(key);
      if (existing) existing.quantity += updated.quantity;
      else itemsByKey.set(key, updated);
    }
    return itemsByKey;
  }

  private syncItemWithCatalog({ product, quantity }: TCartItem): TCartItem {
    const catalog = this.catalog;
    if (
      !catalog ||
      (product.variantId === null && !wasCartProductChecked(product, catalog))
    )
      return { product, quantity };

    const match = matchCartProduct(product, catalog.products);
    return { product: match ? toCartProduct(match) : product, quantity };
  }

  get isReserveCatalog() {
    return this.catalogSource === "reserve";
  }

  getItemAvailability = (item: TCartItem): TItemAvailability => {
    const catalog = this.catalog;
    if (!catalog) return "unconfirmed";

    const product = catalog.products.get(cartItemKey(item));
    if (product) return product.available ? "available" : "unavailable";

    return !this.isReserveCatalog &&
      wasCartProductChecked(item.product, catalog)
      ? "needs-selection"
      : "unconfirmed";
  };

  getItemPriceMinor = (item: TCartItem) =>
    this.catalog?.products.get(cartItemKey(item))?.unitPriceMinor;

  getItemSubtotalMinor = (item: TCartItem) => {
    const price = this.getItemPriceMinor(item);
    if (price === undefined) return undefined;

    const subtotal = price * item.quantity;
    return Number.isSafeInteger(subtotal) ? subtotal : null;
  };

  getCartItem = (productId: string) => {
    return this.items.find((item) => cartItemKey(item) === productId);
  };

  getItemState = (productId: string) => {
    const action = this.activeTransitions.get(productId);
    const isAddLoading = action === "add";

    return {
      isAddLoading,
      isAddPending: this.isLoadingStorage || this.isCartBusy || isAddLoading,
      isIncLoading: action === "inc",
      isDecLoading: action === "dec",
      isRemoveLoading: action === "remove",
      isCountChanged: action === "inc" || action === "dec",
      canChangeQuantity: this.canModify && action === undefined,
      canIncreaseQuantity:
        (this.getCartItem(productId)?.quantity ?? 0) < MAX_ORDER_ITEM_QUANTITY,
    };
  };

  get isCartUpdating() {
    return this.activeTransitions.size > 0 || this.isCartBusy;
  }

  get isCartBusy() {
    return (
      this.isCheckingAvailability ||
      this.isWorking ||
      this.globalAction !== null
    );
  }

  get canModify() {
    return this.isInitialized && !this.isCartBusy && !this.pendingAttempt;
  }

  get cartRecovery() {
    if (this.storageError) return "restore";
    return this.pendingAttempt ? "resume" : null;
  }

  get isClearing() {
    return this.globalAction === "clear";
  }

  private isRemoving(item: TCartItem) {
    return this.activeTransitions.get(cartItemKey(item)) === "remove";
  }

  get items() {
    return this.displayedItems.filter((item) => !this.isRemoving(item));
  }

  get isCartTransitioningToEmpty() {
    return (
      this.globalAction !== null ||
      (this.isEmpty && this.displayedItems.length > 0)
    );
  }

  private get orderItems() {
    return this.pendingAttempt?.request.items ?? this.availableItems;
  }

  get totalItems() {
    return this.orderItems.reduce((sum, item) => sum + item.quantity, 0);
  }

  get uniqueItemsCount() {
    return this.orderItems.length;
  }

  get totalPriceMinor() {
    if (this.pendingAttempt) return null;

    let total = 0;
    for (const item of this.availableItems) {
      const subtotal = this.getItemSubtotalMinor(item);
      if (subtotal == null || !Number.isSafeInteger(total + subtotal))
        return null;
      total += subtotal;
    }
    return total;
  }

  private get availableItems() {
    return this.items.filter(
      (item) => this.getItemAvailability(item) === "available",
    );
  }

  get isEmpty() {
    return this.items.length === 0;
  }

  get hasAvailableItems() {
    return this.availableItems.length > 0;
  }

  get checkoutLimitMessage(): string | null {
    if (this.pendingAttempt) return null;
    if (this.availableItems.length > MAX_ORDER_ITEMS) {
      return `В одном заказе может быть не больше ${MAX_ORDER_ITEMS} позиций.`;
    }
    if (
      this.availableItems.some(
        ({ quantity }) => quantity > MAX_ORDER_ITEM_QUANTITY,
      )
    ) {
      return `Уменьшите количество до ${MAX_ORDER_ITEM_QUANTITY} единиц на позицию.`;
    }
    return this.totalPriceMinor === null
      ? "Слишком большая сумма заказа. Уменьшите количество товаров."
      : null;
  }

  get canUseCheckoutLock() {
    return this.#storage.canCheckout;
  }

  get checkoutAction() {
    if (!this.canUseCheckoutLock) return "unsupported";
    if (this.isCheckoutDenied) return "denied";
    if (!this.pendingAttempt) return "new-order";
    return this.needsCheckoutSync ? "save-cart" : "retry-order";
  }

  get canCheckout() {
    return (
      this.ownerId !== null &&
      this.canUseCheckoutLock &&
      this.canModify &&
      !this.isCheckoutDenied &&
      !this.needsCatalogCheck &&
      !this.hasUnconfirmedItems &&
      this.catalogCanCheckout &&
      this.hasAvailableItems &&
      this.checkoutLimitMessage === null
    );
  }

  get canResumeCheckout() {
    return (
      this.isInitialized &&
      this.canUseCheckoutLock &&
      !this.isCartBusy &&
      !this.isCheckoutDenied &&
      this.pendingAttempt !== null
    );
  }

  get guestTransfer() {
    if (
      !this.ownerId ||
      !this.guestItems.length ||
      this.hasDismissedGuestTransfer ||
      this.pendingAttempt
    )
      return null;

    const personal = this.combineItems(this.items);
    const merged = this.combineItems([...this.items, ...this.guestItems]);
    const overlaps = [...merged.entries()]
      .filter(
        ([key, item]) =>
          personal.has(key) && item.quantity !== personal.get(key)?.quantity,
      )
      .map(([, item]) => item);
    const exceedsLimit = [...merged.values()].some(
      ({ quantity }) => quantity > MAX_ORDER_ITEM_QUANTITY,
    );

    return { items: [...merged.values()], overlaps, exceedsLimit };
  }

  dismissGuestTransfer = () => {
    this.hasDismissedGuestTransfer = true;
  };

  transferGuestItems = async () => {
    const scope = this.#scope;
    const transfer = this.guestTransfer;
    if (!this.canModify || !transfer || transfer.exceedsLimit) return;
    const confirmedPersonal = this.items.map((item) => toJS(item));
    const confirmedGuest = toJS(this.guestItems);
    const cart = { items: toJS(transfer.items), attempt: null };
    this.isWorking = true;
    try {
      await this.#storageWriteQueue;
      const snapshot = await this.#storage.access(scope.ownerId, (latest) =>
        scope === this.#scope &&
        !latest.cart.attempt &&
        isSameCartItems(latest.cart.items, confirmedPersonal) &&
        isSameCartItems(latest.guest, confirmedGuest)
          ? { cart, guest: [] }
          : null,
      );
      if (scope !== this.#scope) return;
      runInAction(() => this.applySnapshot(snapshot));
      showToast(
        snapshot.cart === cart
          ? { title: "Товары перенесены в вашу корзину", type: "success" }
          : {
              title: "Корзина изменилась. Проверьте состав переноса.",
              type: "warning",
            },
      );
    } catch {
      if (scope === this.#scope)
        showToast({
          title: "Не удалось сохранить перенос товаров",
          type: "error",
        });
    } finally {
      if (scope === this.#scope)
        runInAction(() => {
          this.isWorking = false;
        });
    }
  };

  addToCart = (product: TProduct, { isFromCheckoutCatalog = false } = {}) => {
    if (!this.canModify || !product.available) return;

    const { variantId } = product;
    const existingItem = this.getCartItem(variantId);

    if (existingItem) {
      this.changeQuantity(variantId, existingItem, existingItem.quantity + 1);
      return;
    }

    this.startItemTransition(variantId, "add");
    const confirmed = this.catalog?.products.get(variantId);
    if (isFromCheckoutCatalog && !confirmed) {
      const checkedProductIds = new Set(this.catalog?.checkedProductIds);
      checkedProductIds.delete(product.productId);
      this.catalog = {
        products: new Map(this.catalog?.products).set(variantId, product),
        checkedVariantIds: this.catalog?.checkedVariantIds ?? new Set(),
        checkedProductIds,
      };
    }
    this.displayedItems.push({
      product: toCartProduct(confirmed ?? product),
      quantity: 1,
    });

    showToast({
      title: "Товар добавлен в корзину",
      type: "success",
      description: product.name,
    });
  };

  private returnItemToCart(item: TCartItem, undoGeneration: number) {
    if (!this.canModify || undoGeneration !== this.#undoGeneration) return;
    const updated = this.syncItemWithCatalog(item);
    const key = cartItemKey(updated);
    if (this.getCartItem(key)) return;

    this.startItemTransition(key, "add", {
      duration: UNDO_TRANSITION_MS,
    });
    this.displayedItems.push(updated);
    if (!this.catalog?.products.has(key)) void this.checkStoredAvailability();
  }

  removeFromCart = (productId: string) => {
    if (!this.canModify) return;

    const item = this.getCartItem(productId);
    if (!item) return;

    const undoGeneration = this.#undoGeneration;

    this.startItemTransition(productId, "remove", {
      onComplete: () => {
        showToast({
          title: "Товар убран",
          type: "success",
          description: item.product.name,
          buttonLabel: "Вернуть",
          action: () => this.returnItemToCart(item, undoGeneration),
        });
      },
    });
  };

  setQuantity = (productId: string, quantity: number) => {
    if (!this.canModify) return;

    if (quantity < 1) {
      this.removeFromCart(productId);
      return;
    }

    const item = this.getCartItem(productId);
    if (!item || !Number.isSafeInteger(quantity)) return;
    const availability = this.getItemAvailability(item);
    if (availability !== "available" && availability !== "unconfirmed") return;
    this.changeQuantity(productId, item, quantity);
  };

  private changeQuantity(key: string, item: TCartItem, quantity: number) {
    if (!Number.isSafeInteger(quantity) || quantity === item.quantity) return;
    if (quantity > MAX_ORDER_ITEM_QUANTITY && quantity > item.quantity) return;
    const action = quantity > item.quantity ? "inc" : "dec";
    this.startItemTransition(key, action);
    item.quantity = quantity;
  }

  clearCart = () => {
    if (!this.canModify || this.isEmpty) return;

    this.runGlobalTransition("clear", () => {
      this.displayedItems = this.displayedItems.filter((item) =>
        this.isRemoving(item),
      );
      showToast({ title: "Корзина очищена", type: "success" });
    });
  };

  removeUnavailableItems = () => {
    if (!this.canModify) return;

    const isUnavailable = (item: TCartItem) =>
      this.getItemAvailability(item) === "unavailable";
    const unavailableCount = this.items.filter(isUnavailable).length;
    if (unavailableCount === 0) return;

    this.displayedItems = this.displayedItems.filter(
      (item) => !isUnavailable(item) || this.isRemoving(item),
    );
    showToast({
      title:
        unavailableCount === 1
          ? "Недоступный товар удален"
          : "Недоступные товары удалены",
      type: "success",
    });
  };

  private markCatalogChanges(before: ReadonlyMap<string, number | undefined>) {
    const changed = this.items.filter((item) => {
      const key = cartItemKey(item);
      if (this.getItemAvailability(item) !== "available")
        return before.has(key);
      return this.getItemPriceMinor(item) !== before.get(key);
    });
    if (!changed.length) return false;

    this.changedVariantIds = new Set(changed.map(cartItemKey));
    const hasUnavailable = changed.some(
      (item) => this.getItemAvailability(item) === "unavailable",
    );
    const scope = this.#scope;
    const removeUnavailable = () => {
      if (scope === this.#scope) this.removeUnavailableItems();
    };
    showToast({
      title: "Цены или наличие изменились",
      type: "warning",
      description: "Проверьте обновлённые позиции и подтвердите заказ.",
      ...(hasUnavailable
        ? {
            buttonLabel: "Удалить недоступные",
            action: removeUnavailable,
          }
        : {}),
    });
    return true;
  }

  checkout = async () => {
    const scope = this.#scope;
    const { ownerId, send } = scope;
    const { origin } = this.#storage;
    if (
      !ownerId ||
      !origin ||
      !send ||
      (!this.canCheckout && !this.canResumeCheckout)
    )
      return;

    const pending = this.pendingAttempt;
    const confirmedItems = new Map(
      this.items.map((item) => [cartItemKey(item), item.quantity]),
    );
    this.isWorking = true;
    try {
      await this.#storageWriteQueue;
      await this.#storage.checkout(ownerId, async () => {
        if (scope !== this.#scope) return;

        if (this.#checkoutResult) {
          await this.finishCheckout(scope, this.#checkoutResult);
          return;
        }

        const latest = await this.#storage.access(ownerId);
        if (scope !== this.#scope || !scope.stored) return;
        if (
          !isSameCartState(scope.stored, latest.cart) ||
          latest.cart.attempt?.request.requestId !== pending?.request.requestId
        ) {
          this.adoptUpdatedCart(latest);
          return;
        }
        const attempt =
          latest.cart.attempt ??
          (await this.prepareCheckout(scope, ownerId, origin, confirmedItems));
        if (!attempt || scope !== this.#scope) return;

        let outcome: TOrderReceipt | ApiError;
        try {
          outcome = await send(
            ownerId,
            attempt.request,
            scope.controller.signal,
          );
        } catch (error) {
          if (scope !== this.#scope) return;
          const failure = safeApiError(error);
          if (!this.canResolveFailure(failure, pending !== null)) return;
          outcome = failure;
        }
        if (scope !== this.#scope) return;

        this.#checkoutResult = { attempt, outcome };
        if (!("code" in outcome))
          runInAction(() => {
            this.recentOrderId = outcome.id;
          });
        await this.finishCheckout(scope, this.#checkoutResult);
      });
    } catch {
      if (scope !== this.#scope) return;
      const outcome = this.#checkoutResult?.outcome;
      const isConfirmed = outcome !== undefined && !("code" in outcome);
      runInAction(() => {
        this.needsCheckoutSync = outcome !== undefined;
      });
      showToast({
        title: isConfirmed
          ? "Заказ оформлен. Корзина не обновилась."
          : "Не удалось сохранить корзину",
        description: isConfirmed
          ? `Заказ №${outcome.id} на ${formatPriceMinor(outcome.totalPriceMinor)}. Повторите сохранение корзины.`
          : "Повторите действие.",
        type: "error",
      });
    } finally {
      if (scope === this.#scope)
        runInAction(() => {
          this.isWorking = false;
        });
    }
  };

  private async prepareCheckout(
    scope: TCartScope,
    ownerId: string,
    origin: string,
    confirmedItems: ReadonlyMap<string, number>,
  ) {
    const check = await this.checkCatalog(scope);
    if (
      !check ||
      check.hasChanges ||
      scope !== this.#scope ||
      !this.hasAvailableItems ||
      this.checkoutLimitMessage
    )
      return null;

    const items = this.items;
    if (
      confirmedItems.size !== items.length ||
      items.some(
        (item) => confirmedItems.get(cartItemKey(item)) !== item.quantity,
      )
    ) {
      this.notifyCartChanged();
      return null;
    }

    const cart: TCartState = {
      items: items.map((item) => toJS(item)),
      attempt: {
        origin,
        ownerId,
        request: {
          requestId: crypto.randomUUID(),
          catalogVersion: check.catalog.catalogVersion,
          items: this.availableItems.map((item) => ({
            variantId: cartItemKey(item),
            quantity: item.quantity,
          })),
        },
      },
    };
    const snapshot = await this.#storage.access(ownerId, (latest) =>
      scope === this.#scope &&
      scope.stored &&
      isSameCartState(scope.stored, latest.cart)
        ? { ...latest, cart }
        : null,
    );
    if (scope !== this.#scope) return null;
    if (snapshot.cart !== cart) {
      this.adoptUpdatedCart(snapshot);
      return null;
    }

    runInAction(() => {
      scope.stored = cart;
      this.pendingAttempt = cart.attempt;
      this.changedVariantIds = new Set();
    });
    return cart.attempt;
  }

  private adoptUpdatedCart(
    snapshot: Awaited<ReturnType<CartStorage["access"]>>,
  ) {
    runInAction(() => this.applySnapshot(snapshot));
    this.notifyCartChanged();
  }

  private notifyCartChanged() {
    showToast({
      title: "Корзина изменилась. Проверьте её перед продолжением.",
      type: "warning",
    });
  }

  private canResolveFailure(failure: ApiError, isReplay: boolean) {
    switch (failure.code) {
      case "PERMISSION_DENIED":
        if (!isReplay) return true;
        this.showCheckoutDenial();
        return false;
      case "CHECKOUT_UNAVAILABLE":
      case "CATALOG_UNAVAILABLE":
        if (!isReplay) return true;
        break;
      case "CATALOG_CHANGED":
      case "ITEM_UNAVAILABLE":
      case "REQUEST_ID_CONFLICT":
      case "VALIDATION_ERROR":
      case "PAYLOAD_TOO_LARGE":
        return true;
    }
    showToast({
      title: "Не удалось подтвердить результат заказа",
      description: "Когда связь восстановится, повторите сохранённую попытку.",
      type: "warning",
    });
    return false;
  }

  private async finishCheckout(scope: TCartScope, result: TResolvedCheckout) {
    const { attempt, outcome } = result;
    const receipt = "code" in outcome ? null : outcome;
    const snapshot = await this.#storage.access(attempt.ownerId, (latest) => {
      if (
        scope !== this.#scope ||
        latest.cart.attempt?.request.requestId !== attempt.request.requestId
      )
        return null;

      const quantities = new Map(
        attempt.request.items.map(({ variantId, quantity }) => [
          variantId,
          quantity,
        ]),
      );
      const items = receipt
        ? latest.cart.items.flatMap((item) => {
            const quantity =
              item.quantity - (quantities.get(cartItemKey(item)) ?? 0);
            return quantity > 0 ? [{ ...item, quantity }] : [];
          })
        : latest.cart.items;
      return { ...latest, cart: { items, attempt: null } };
    });
    if (scope !== this.#scope) return;
    this.#checkoutResult = null;

    runInAction(() => {
      this.needsCheckoutSync = false;
      if (receipt) {
        this.runGlobalTransition("checkout", () =>
          this.applySnapshot(snapshot),
        );
      } else {
        this.applySnapshot(snapshot);
      }
    });

    if (!("code" in outcome)) {
      showToast({
        title: "Заказ успешно оформлен",
        description: `Заказ №${outcome.id} на ${formatPriceMinor(outcome.totalPriceMinor)}.`,
        type: "success",
      });
    } else {
      await this.handleOrderRefusal(scope, outcome);
    }
  }

  private showCheckoutDenial() {
    runInAction(() => {
      this.isCheckoutDenied = true;
    });
    showToast({
      title: "Нет права на оформление заказов",
      description: "Товары сохранены в вашей корзине.",
      type: "warning",
    });
  }

  private async handleOrderRefusal(scope: TCartScope, error: ApiError) {
    switch (error.code) {
      case "PERMISSION_DENIED":
        this.showCheckoutDenial();
        break;
      case "CATALOG_CHANGED":
      case "ITEM_UNAVAILABLE":
      case "CATALOG_UNAVAILABLE":
      case "CHECKOUT_UNAVAILABLE":
        runInAction(() => {
          this.needsCatalogCheck = true;
          this.changedVariantIds = new Set(error.variantIds);
        });
        showToast({
          title: "Сервер не подтвердил цены или наличие",
          description: "Проверьте корзину после обновления каталога.",
          type: "warning",
        });
        await this.checkCatalog(scope);
        break;
      default:
        showToast({
          title: "Сервер отклонил попытку оформления",
          description: "Проверьте корзину перед новой попыткой.",
          type: "error",
        });
    }
  }
}

export const cartM = new CartM(
  fetchCatalogAvailability,
  new CartStorage(API_ORIGIN),
);
