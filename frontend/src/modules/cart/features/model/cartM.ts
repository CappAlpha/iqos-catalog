import {
  compareShallow,
  computed,
  makeAutoObservable,
  observableRef,
  reaction,
  runInAction,
} from "mobx";

import {
  refreshCatalog,
  type TCatalogResult,
  type TProduct,
} from "@/modules/catalog";
import { showToast } from "@/shared/lib/showToast";

import {
  cartItemKey,
  matchCartProduct,
  toCartProduct,
} from "../lib/cart-catalog.util";
import {
  readCartItems,
  readLocalOrders,
  writeCartItems,
} from "../lib/cartValidation";
import { storage } from "../lib/getStorage";
import { CART_STORAGE_KEY, ORDERS_STORAGE_KEY } from "./constants";
import type { TCartItem, TOrder } from "./types";

type TGlobalActionType = "checkout" | "clear";
type TCartActionType = "add" | "inc" | "dec" | "remove";
type TItemAvailability =
  "available" | "unavailable" | "unconfirmed" | "needs-selection";

const CART_TRANSITION_MS = 400;
const UNDO_TRANSITION_MS = 600;

export class CartM {
  displayedItems: TCartItem[] = [];
  orderHistory: TOrder[] = [];
  isInitialized = false;
  isLoadingStorage = false;
  storageError: string | null = null;
  catalogSource: TCatalogResult["source"] | null = null;
  catalogCanCheckout = false;
  confirmedProducts: ReadonlyMap<string, TProduct> | null = null;
  isCheckingAvailability = false;
  recentOrderId: string | null = null;

  activeTransitions = new Map<string, TCartActionType>();
  globalAction: TGlobalActionType | null = null;

  #globalTimer: ReturnType<typeof setTimeout> | null = null;
  readonly #itemTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #recentOrderTimer: ReturnType<typeof setTimeout> | null = null;
  #storageWriteQueue: Promise<void> = Promise.resolve();
  #undoGeneration = 0;
  #hasLoadedLocalOrders = false;
  #loadingLocalOrders: Promise<boolean> | undefined;
  readonly #refreshCatalog: typeof refreshCatalog;

  constructor(refresh: typeof refreshCatalog) {
    this.#refreshCatalog = refresh;

    makeAutoObservable(
      this,
      {
        items: computed({ equals: compareShallow }),
        confirmedProducts: observableRef,
      },
      { autoBind: true },
    );

    reaction(
      () => (this.isInitialized ? writeCartItems(this.items) : null),
      (value) => {
        if (value !== null) this.persist(CART_STORAGE_KEY, value);
      },
    );
  }

  private readonly persist = (key: string, value: string) => {
    this.#storageWriteQueue = this.#storageWriteQueue
      .catch(() => {})
      .then(() => storage.set(key, value))
      .catch((error: unknown) => {
        console.error(`Ошибка сохранения данных (${key})`, error);
      });
  };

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

  loadStore = async () => {
    if (this.isInitialized || this.isLoadingStorage) return;

    this.isLoadingStorage = true;
    this.storageError = null;

    try {
      const { value } = await storage.get(CART_STORAGE_KEY);
      const items = readCartItems(value);

      runInAction(() => {
        this.displayedItems = items;
        this.syncItemsWithCatalog();
        this.isInitialized = true;
      });

      void this.loadLocalHistory();
      if (this.confirmedProducts) this.notifyUnavailableItems();
    } catch (e) {
      console.error("Ошибка загрузки хранилища", e);
      runInAction(() => {
        this.storageError = "Не удалось загрузить корзину. Повторите попытку.";
      });
    } finally {
      runInAction(() => {
        this.isLoadingStorage = false;
      });
    }
  };

  private loadLocalHistory(): Promise<boolean> {
    if (this.#hasLoadedLocalOrders) return Promise.resolve(true);

    this.#loadingLocalOrders ??= storage
      .get(ORDERS_STORAGE_KEY)
      .then(({ value }) => {
        const orders = readLocalOrders(value);
        runInAction(() => {
          this.orderHistory = orders;
          this.#hasLoadedLocalOrders = true;
        });
        return true;
      })
      .catch((error: unknown) => {
        console.error("Ошибка загрузки истории заказов", error);
        return false;
      })
      .finally(() => {
        this.#loadingLocalOrders = undefined;
      });

    return this.#loadingLocalOrders;
  }

  syncCatalogAndNotify = (catalog: TCatalogResult) => {
    this.catalogSource = catalog.source;
    this.catalogCanCheckout = catalog.canCheckout;
    if (this.isReserveCatalog) return;

    this.confirmedProducts = new Map(
      catalog.products.map((product) => [product.variantId, product]),
    );
    this.syncItemsWithCatalog();
    if (this.isInitialized && !this.isCheckingAvailability) {
      this.notifyUnavailableItems();
    }
  };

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

  refreshAvailability = async () => {
    if (this.isCartBusy) return false;
    this.isCheckingAvailability = true;

    try {
      const catalog = await this.#refreshCatalog();
      if (catalog.canCheckout) return true;

      showToast({
        title: "Не удалось проверить наличие товаров",
        type: "warning",
        description:
          catalog.source === "reserve"
            ? "Доступен только резервный каталог. Повторите проверку позже."
            : "Оформление временно недоступно.",
      });
      return false;
    } catch (error: unknown) {
      console.error("Ошибка проверки доступности товаров", error);
      showToast({
        title: "Не удалось проверить наличие товаров",
        type: "error",
        description: "Оформление заказа временно недоступно",
      });
      return false;
    } finally {
      runInAction(() => {
        this.isCheckingAvailability = false;
      });
    }
  };

  private syncItemsWithCatalog = () => {
    if (!this.confirmedProducts) return;

    const itemsByKey = new Map<string, TCartItem>();
    for (const item of this.items) {
      const updated = this.syncItemWithCatalog(item);
      const key = cartItemKey(updated);
      const existing = itemsByKey.get(key);
      if (existing) {
        existing.quantity += updated.quantity;
      } else {
        itemsByKey.set(key, updated);
      }
    }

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

  private syncItemWithCatalog({ product, quantity }: TCartItem): TCartItem {
    const match =
      this.confirmedProducts &&
      matchCartProduct(product, this.confirmedProducts);
    return { product: match ? toCartProduct(match) : product, quantity };
  }

  get isReserveCatalog() {
    return this.catalogSource === "reserve";
  }

  getItemAvailability = (item: TCartItem): TItemAvailability => {
    if (!this.confirmedProducts) return "unconfirmed";

    const product = this.confirmedProducts.get(cartItemKey(item));
    if (!product)
      return this.isReserveCatalog ? "unconfirmed" : "needs-selection";

    return product.available ? "available" : "unavailable";
  };

  getItemPriceMinor = (item: TCartItem) =>
    this.confirmedProducts?.get(cartItemKey(item))?.unitPriceMinor;

  getCartItem = (productId: string) => {
    return this.items.find((item) => cartItemKey(item) === productId);
  };

  getItemState = (productId: string) => {
    const action = this.activeTransitions.get(productId);

    return {
      isAddLoading: action === "add",
      isIncLoading: action === "inc",
      isDecLoading: action === "dec",
      isRemoveLoading: action === "remove",
      isCountChanged: action === "inc" || action === "dec",
      canChangeQuantity: this.canModify && action === undefined,
    };
  };

  get isCartUpdating() {
    return this.activeTransitions.size > 0 || this.isCartBusy;
  }

  private get isCartBusy() {
    return this.isCheckingAvailability || this.globalAction !== null;
  }

  get canModify() {
    return this.isInitialized && !this.isCartBusy;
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

  get totalItems() {
    return this.availableItems.reduce((sum, item) => sum + item.quantity, 0);
  }

  get uniqueItemsCount() {
    return this.availableItems.length;
  }

  get totalPriceMinor() {
    return this.availableItems.reduce(
      (sum, item) => sum + (this.getItemPriceMinor(item) ?? 0) * item.quantity,
      0,
    );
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

  addToCart = (product: TProduct) => {
    if (!this.canModify || !product.available) return;

    const { variantId } = product;
    const existingItem = this.getCartItem(variantId);

    if (existingItem) {
      this.changeQuantity(variantId, existingItem, existingItem.quantity + 1);
      return;
    }

    this.startItemTransition(variantId, "add");
    const confirmed = this.confirmedProducts?.get(variantId);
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

  checkout = () => {
    if (!this.canModify || this.isEmpty) return;

    void this.checkAvailabilityAndCheckout();
  };

  private checkAvailabilityAndCheckout = async () => {
    if (!(await this.loadLocalHistory())) {
      showToast({
        title: "Не удалось загрузить историю заказов",
        type: "error",
      });
      return;
    }
    if (!this.canModify) return;

    const previouslyAvailable = new Set(this.availableItems.map(cartItemKey));
    const isAvailabilityCheckSuccessful = await this.refreshAvailability();
    if (!isAvailabilityCheckSuccessful) return;

    const newlyUnavailable = this.items.filter(
      (item) =>
        previouslyAvailable.has(cartItemKey(item)) &&
        this.getItemAvailability(item) !== "available",
    );
    const newlyAvailable = this.availableItems.filter(
      (item) => !previouslyAvailable.has(cartItemKey(item)),
    );

    if (newlyUnavailable.length > 0 || newlyAvailable.length > 0) {
      this.notifyAvailabilityDiff(newlyUnavailable, newlyAvailable);
      return;
    }

    if (!this.hasAvailableItems) {
      showToast({
        title: "Нет доступных товаров",
        type: "warning",
        description: "Добавьте доступный товар, чтобы оформить заказ",
      });
      return;
    }

    this.executeCheckout();
  };

  private notifyAvailabilityDiff = (
    newlyUnavailable: TCartItem[],
    newlyAvailable: TCartItem[],
  ) => {
    const formatNames = (items: TCartItem[]) =>
      items.map(({ product }) => product.name).join(", ");

    if (newlyUnavailable.length > 0 && newlyAvailable.length === 0) {
      const isSingle = newlyUnavailable.length === 1;
      showToast({
        title: isSingle ? "Товар стал недоступен" : "Товары стали недоступны",
        type: "warning",
        description: `${formatNames(newlyUnavailable)}. Проверьте заказ перед оформлением`,
        buttonLabel: "Удалить",
        action: this.removeUnavailableItems,
      });
    } else if (newlyAvailable.length > 0 && newlyUnavailable.length === 0) {
      const isSingle = newlyAvailable.length === 1;
      showToast({
        title: isSingle ? "Товар стал доступен" : "Товары стали доступны",
        type: "warning",
        description: `${formatNames(newlyAvailable)}. Проверьте заказ перед оформлением`,
      });
    } else {
      showToast({
        title: "Статус товаров изменился",
        type: "warning",
        description: `Недоступны: ${formatNames(newlyUnavailable)}. Доступны: ${formatNames(newlyAvailable)}. Проверьте заказ перед оформлением`,
        buttonLabel: "Удалить недоступные",
        action: this.removeUnavailableItems,
      });
    }
  };

  private executeCheckout = () => {
    const orderItems = this.availableItems.map((item) => ({
      product: { id: cartItemKey(item), name: item.product.name },
      quantity: item.quantity,
    }));
    const orderedVariants = new Set(
      orderItems.map(({ product }) => product.id),
    );
    const orderTotalPrice = this.totalPriceMinor / 100;

    this.runGlobalTransition("checkout", () => {
      const orderId = crypto.randomUUID();

      this.orderHistory.unshift({
        id: orderId,
        date: new Date().toISOString(),
        items: orderItems,
        totalPrice: orderTotalPrice,
      });
      this.persist(ORDERS_STORAGE_KEY, JSON.stringify(this.orderHistory));

      this.displayedItems = this.displayedItems.filter(
        (item) =>
          !orderedVariants.has(cartItemKey(item)) || this.isRemoving(item),
      );

      this.recentOrderId = orderId;
      if (this.#recentOrderTimer) clearTimeout(this.#recentOrderTimer);
      this.#recentOrderTimer = setTimeout(() => {
        runInAction(() => {
          this.recentOrderId = null;
          this.#recentOrderTimer = null;
        });
      }, 600);

      showToast({
        title: "Заказ успешно оформлен",
        type: "success",
      });
    });
  };
}

export const cartM = new CartM(refreshCatalog);
