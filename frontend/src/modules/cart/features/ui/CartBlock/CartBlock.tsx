import clsx from "clsx";
import { observer } from "mobx-react-lite";

import { ROUTES } from "@/shared/config/routes";
import { Button } from "@/shared/ui/Button";

import { cartItemKey } from "../../lib/cart-catalog.util";
import { cartM } from "../../model/cartM";
import { MAX_ORDER_ITEM_QUANTITY } from "../../model/constants";
import { CartList } from "../CartList";
import { CartSidebar } from "../CartSidebar";

import s from "./CartBlock.module.scss";

export const CartBlock = observer(() => {
  const {
    isEmpty,
    isCartTransitioningToEmpty,
    isInitialized,
    storageError,
    loadStore,
    guestTransfer,
    canModify,
    pendingAttempt,
  } = cartM;

  if (storageError) {
    return (
      <div className={s.emptyState} role="alert">
        <h2>Корзина недоступна</h2>
        <p>{storageError}</p>
        <Button onClick={loadStore}>Повторить загрузку</Button>
      </div>
    );
  }

  if (!isInitialized) {
    return (
      <div className={s.loadingState}>
        <div className={s.loader} />
      </div>
    );
  }

  return (
    <>
      {guestTransfer && (
        <section className={s.emptyState} aria-label="Перенос гостевой корзины">
          <h2>Товары из гостевой корзины</h2>
          <p>Перенести товары в корзину вашего аккаунта?</p>
          {guestTransfer.overlaps.length > 0 && (
            <p>
              Количество после объединения:{" "}
              {guestTransfer.overlaps
                .map((item) => `${item.product.name} — ${item.quantity} шт.`)
                .join(", ")}
              .
            </p>
          )}
          {guestTransfer.exceedsLimit && (
            <p>
              Уменьшите количество товаров в корзинах. Лимит на одну позицию —{" "}
              {MAX_ORDER_ITEM_QUANTITY} шт.
            </p>
          )}
          {guestTransfer.overlaps.length === 0 && (
            <ul className={s.guestItems}>
              {cartM.guestItems.map((item) => (
                <li key={cartItemKey(item)}>
                  {item.product.name} × {item.quantity}
                </li>
              ))}
            </ul>
          )}
          <div className={s.transferActions}>
            <Button
              onClick={cartM.transferGuestItems}
              disabled={!canModify || guestTransfer.exceedsLimit}
              loading={cartM.isWorking}
            >
              Перенести товары
            </Button>
            <Button
              color="outline"
              onClick={cartM.dismissGuestTransfer}
              disabled={cartM.isWorking}
            >
              Оставить в гостевой корзине
            </Button>
          </div>
        </section>
      )}
      {isEmpty && !isCartTransitioningToEmpty && !pendingAttempt ? (
        <div className={s.emptyState}>
          <h2>Ваша корзина пуста</h2>
          <p>Добавьте товары из каталога, чтобы оформить заказ.</p>
          <Button to={ROUTES.CATALOG} className={s.linkCatalog}>
            Перейти в каталог
          </Button>
        </div>
      ) : (
        <div
          className={clsx(
            s.wrap,
            isCartTransitioningToEmpty && s.emptyStateSkeleton,
          )}
        >
          <CartList />

          <CartSidebar />
        </div>
      )}
    </>
  );
});
