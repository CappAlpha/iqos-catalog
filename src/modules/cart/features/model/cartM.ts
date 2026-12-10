import {
  autorun,
  compareShallow,
  computed,
  makeAutoObservable,
  runInAction,
  toJS,
} from "mobx";
import { queryClient } from "mobx-tanstack-query/preset";

import { fetchCatalog } from "@/modules/catalog/features/api/fetchCatalog";
import { CATALOG_QUERY_KEY } from "@/modules/catalog/features/model/constants";
import type {
  TCatalogResult,
  TProduct,
} from "@/modules/catalog/features/model/types";
import { customToastTemplate } from "@/shared/lib/customToastTemplate";
import { parseSafe } from "@/shared/lib/parseSafe";

import { parseCartItems, parseOrders } from "../lib/cartValidation";
import { storage } from "../lib/getStorage";
import { CART_STORAGE_KEY, ORDERS_STORAGE_KEY } from "./constants";
import type { TCartItem, TOrder } from "./types";

type TGlobalActionType = "checkout" | "clear";
type TCartActionType = "add" | "inc" | "dec" | "remove";

const CART_TRANSITION_MS = 400;
const UNDO_TRANSITION_MS = 600;

const getProductKey = (product: TProduct): string =>
  `${product.originalId ?? product.id}:::${product.name.trim()}`;

class CartM {
  displayedItems: TCartItem[] = [];
  orderHistory: TOrder[] = [];
  isInitialized = false;
  isLoadingStorage = false;
  storageError: string | null = null;
  isReserveCatalog = false;
  isCheckingAvailability = false;
  recentOrderId: string | null = null;

  activeTransitions = new Map<string, TCartActionType>();
  globalAction: TGlobalActionType | null = null;

  #globalTimer: ReturnType<typeof setTimeout> | null = null;
  readonly #itemTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #recentOrderTimer: ReturnType<typeof setTimeout> | null = null;
  #storageWriteQueue: Promise<void> = Promise.resolve();
  #undoGeneration = 0;
  #catalogProducts = new Map<string, TProduct>();

  constructor() {
    makeAutoObservable(
      this,
      { items: computed({ equals: compareShallow }) },
      { autoBind: true },
    );

    autorun(() => {
      if (!this.isInitialized) return;
      const value = JSON.stringify(this.items);
      this.persist(CART_STORAGE_KEY, value);
    });

    autorun(() => {
      if (!this.isInitialized) return;
      const value = JSON.stringify(toJS(this.orderHistory));
      this.persist(ORDERS_STORAGE_KEY, value);
    });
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
        this.activeTransitions.delete(productId);
        this.#itemTimers.delete(productId);
        onComplete?.();
      });
    }, duration);

    this.#itemTimers.set(productId, timer);
  }

  private removeDisplayedItem(productId: string) {
    this.displayedItems = this.displayedItems.filter(
      ({ product }) => product.id !== productId,
    );
  }

  loadStore = async () => {
    if (this.isInitialized || this.isLoadingStorage) return;

    this.isLoadingStorage = true;
    this.storageError = null;

    try {
      const [{ value: cart }, { value: orders }] = await Promise.all([
        storage.get(CART_STORAGE_KEY),
        storage.get(ORDERS_STORAGE_KEY),
      ]);

      runInAction(() => {
        this.displayedItems = parseCartItems(parseSafe<unknown>(cart, []));
        this.syncItemsWithCatalog();
        this.orderHistory = parseOrders(parseSafe<unknown>(orders, []));
        this.isInitialized = true;
      });

      if (this.#catalogProducts.size > 0) this.notifyUnavailableItems();
    } catch (e) {
      console.error("Ошибка загрузки хранилища", e);
      runInAction(() => {
        this.storageError =
          "Не удалось загрузить корзину и историю заказов. Повторите попытку.";
      });
    } finally {
      runInAction(() => {
        this.isLoadingStorage = false;
      });
    }
  };

  syncCatalogAndNotify = (catalog: TCatalogResult) => {
    this.isReserveCatalog = catalog.source === "reserve";
    if (this.isReserveCatalog) return;

    this.#catalogProducts = new Map(
      catalog.products.map((product) => [getProductKey(product), product]),
    );
    this.syncItemsWithCatalog();
    if (this.isInitialized && !this.isCheckingAvailability) {
      this.notifyUnavailableItems();
    }
  };

  private notifyUnavailableItems = () => {
    const unavailableItems = this.items.filter(
      ({ product }) => !product.available,
    );

    if (unavailableItems.length === 0) return;

    customToastTemplate({
      title: "Товар недоступен",
      type: "warning",
      description: unavailableItems
        .map(({ product }) => product.name)
        .join(", "),
    });
  };

  private refreshAvailability = async () => {
    runInAction(() => {
      this.isCheckingAvailability = true;
    });

    try {
      const catalog = await fetchCatalog();
      queryClient.setQueryData(CATALOG_QUERY_KEY, catalog);
      this.syncCatalogAndNotify(catalog);

      if (catalog.source !== "reserve") return true;

      customToastTemplate({
        title: "Не удалось проверить наличие товаров",
        type: "warning",
        description:
          "Доступен только резервный каталог. Повторите оформление позже.",
      });
      return false;
    } catch (error: unknown) {
      console.error("Ошибка проверки доступности товаров", error);
      customToastTemplate({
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
    if (this.#catalogProducts.size === 0) return;

    this.displayedItems = this.displayedItems.map((item) => {
      if (this.isRemoving(item)) return item;

      const catalogProduct = this.#catalogProducts.get(
        getProductKey(item.product),
      );

      return {
        ...item,
        product: catalogProduct
          ? {
              ...catalogProduct,
              id: item.product.id,
              originalId: catalogProduct.originalId ?? catalogProduct.id,
            }
          : { ...item.product, available: false },
      };
    });
  };

  isProductAvailable = (product: TProduct) => {
    return (
      this.#catalogProducts.get(getProductKey(product))?.available ??
      product.available
    );
  };

  getCartItem = (productId: string) => {
    return this.items.find((item) => item.product.id === productId);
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

  private isRemoving({ product }: TCartItem) {
    return this.activeTransitions.get(product.id) === "remove";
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

  get totalPrice() {
    return this.availableItems.reduce(
      (sum, item) => sum + (item.product.price ?? 0) * item.quantity,
      0,
    );
  }

  private get availableItems() {
    return this.items.filter(({ product }) => product.available);
  }

  get isEmpty() {
    return this.items.length === 0;
  }

  get hasAvailableItems() {
    return this.availableItems.length > 0;
  }

  addToCart = (product: TProduct) => {
    if (!this.canModify || !this.isProductAvailable(product)) return;

    const existingItem = this.getCartItem(product.id);

    if (existingItem) {
      this.setQuantity(product.id, existingItem.quantity + 1);
      return;
    }

    this.startItemTransition(product.id, "add");
    this.displayedItems.push({ product, quantity: 1 });

    customToastTemplate({
      title: "Товар добавлен в корзину",
      type: "success",
      description: product.name,
    });
  };

  private returnItemToCart(
    productId: string,
    item: TCartItem,
    undoGeneration: number,
  ) {
    if (
      !this.canModify ||
      undoGeneration !== this.#undoGeneration ||
      this.getCartItem(productId) ||
      !this.isProductAvailable(item.product)
    ) {
      return;
    }

    this.startItemTransition(productId, "add", {
      duration: UNDO_TRANSITION_MS,
    });
    this.displayedItems.push(item);
  }

  removeFromCart = (productId: string) => {
    if (!this.canModify) return;

    const item = this.getCartItem(productId);
    if (!item) return;

    const undoGeneration = this.#undoGeneration;

    this.startItemTransition(productId, "remove", {
      onComplete: () => {
        customToastTemplate({
          title: "Товар убран",
          type: "success",
          description: item.product.name,
          buttonLabel: "Вернуть",
          action: () => this.returnItemToCart(productId, item, undoGeneration),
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
    if (!item || !this.isProductAvailable(item.product)) return;

    const action = quantity > item.quantity ? "inc" : "dec";
    this.startItemTransition(productId, action);
    item.quantity = quantity;
  };

  clearCart = () => {
    if (!this.canModify || this.isEmpty) return;

    this.runGlobalTransition("clear", () => {
      this.displayedItems = this.displayedItems.filter((item) =>
        this.isRemoving(item),
      );
      customToastTemplate({ title: "Корзина очищена", type: "success" });
    });
  };

  removeUnavailableItems = () => {
    if (!this.canModify) return;

    const unavailableCount = this.items.filter(
      ({ product }) => !product.available,
    ).length;
    if (unavailableCount === 0) return;

    this.displayedItems = this.displayedItems.filter(
      (item) => item.product.available || this.isRemoving(item),
    );
    customToastTemplate({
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
    const previouslyAvailable = new Set(
      this.availableItems.map(({ product }) => getProductKey(product)),
    );

    const isAvailabilityCheckSuccessful = await this.refreshAvailability();
    if (!isAvailabilityCheckSuccessful) return;

    const newlyUnavailable = this.items.filter(
      (item) =>
        previouslyAvailable.has(getProductKey(item.product)) &&
        !item.product.available,
    );
    const newlyAvailable = this.items.filter(
      (item) =>
        !previouslyAvailable.has(getProductKey(item.product)) &&
        item.product.available,
    );

    if (newlyUnavailable.length > 0 || newlyAvailable.length > 0) {
      this.notifyAvailabilityDiff(newlyUnavailable, newlyAvailable);
      return;
    }

    if (!this.hasAvailableItems) {
      customToastTemplate({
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
      customToastTemplate({
        title: isSingle ? "Товар стал недоступен" : "Товары стали недоступны",
        type: "warning",
        description: `${formatNames(newlyUnavailable)}. Проверьте заказ перед оформлением`,
        buttonLabel: "Удалить",
        action: this.removeUnavailableItems,
      });
    } else if (newlyAvailable.length > 0 && newlyUnavailable.length === 0) {
      const isSingle = newlyAvailable.length === 1;
      customToastTemplate({
        title: isSingle ? "Товар стал доступен" : "Товары стали доступны",
        type: "warning",
        description: `${formatNames(newlyAvailable)}. Проверьте заказ перед оформлением`,
      });
    } else {
      customToastTemplate({
        title: "Статус товаров изменился",
        type: "warning",
        description: `Недоступны: ${formatNames(newlyUnavailable)}. Доступны: ${formatNames(newlyAvailable)}. Проверьте заказ перед оформлением`,
        buttonLabel: "Удалить недоступные",
        action: this.removeUnavailableItems,
      });
    }
  };

  private executeCheckout = () => {
    const orderItems = toJS(this.availableItems);
    const orderTotalPrice = this.totalPrice;

    this.runGlobalTransition("checkout", () => {
      const orderId = crypto.randomUUID();

      this.orderHistory.unshift({
        id: orderId,
        date: new Date().toISOString(),
        items: orderItems,
        totalPrice: orderTotalPrice,
      });

      this.displayedItems = this.displayedItems.filter(
        (item) => !item.product.available || this.isRemoving(item),
      );

      this.recentOrderId = orderId;
      if (this.#recentOrderTimer) clearTimeout(this.#recentOrderTimer);
      this.#recentOrderTimer = setTimeout(() => {
        runInAction(() => {
          this.recentOrderId = null;
          this.#recentOrderTimer = null;
        });
      }, 600);

      customToastTemplate({
        title: "Заказ успешно оформлен",
        type: "success",
      });
    });
  };
}

export const cartM = new CartM();
void cartM.loadStore();
