import clsx from "clsx";
import { observer } from "mobx-react-lite";

import { authFormRoute, useAuth } from "@/modules/auth";
import { ROUTES } from "@/shared/config/routes";
import { formatPriceMinor } from "@/shared/lib/formatPrice";
import { pluralize } from "@/shared/lib/pluralize";
import { Button } from "@/shared/ui/Button";

import { cartM } from "../../model/cartM";

import s from "./CartSidebar.module.scss";

const pluralizeItems = pluralize("товар", "товара", "товаров");

export const CartSidebar = observer(() => {
  const auth = useAuth();
  const {
    totalPriceMinor,
    uniqueItemsCount,
    totalItems,
    canCheckout,
    isCartUpdating,
    isCheckingAvailability,
    isReserveCatalog,
    catalogSource,
    refreshAvailability,
    needsCatalogRefreshForCheckout,
    checkoutAction,
    checkoutLimitMessage,
    hasCatalogError,
  } = cartM;

  const isPending = cartM.pendingAttempt !== null;
  const isSavingCart = checkoutAction === "save-cart";
  const priceText =
    totalPriceMinor === null ? null : formatPriceMinor(totalPriceMinor);
  const totalText = priceText ?? (isPending ? "Сумма уточняется" : "—");
  const canSignIn =
    auth.view.status === "guest" ||
    auth.view.status === "expired" ||
    auth.view.status === "blocked";

  return (
    <aside className={s.sidebar}>
      <div className={s.summaryBox}>
        <h3 className={s.summaryTitle}>
          <b>Сумма заказа</b>
        </h3>
        <div className={s.summaryRow}>
          <p>
            <span className={clsx(isCartUpdating && s.updatingText)}>
              {uniqueItemsCount}
            </span>{" "}
            {pluralizeItems(uniqueItemsCount)},{" "}
            <span className={clsx(isCartUpdating && s.updatingText)}>
              {totalItems}
            </span>{" "}
            шт.
          </p>
          {priceText !== null && (
            <p>
              <span className={clsx(isCartUpdating && s.updatingText)}>
                {priceText}
              </span>
            </p>
          )}
        </div>
        <div className={s.summaryTotal}>
          <p>
            <b>Итого</b>
          </p>
          <p>
            <span className={clsx(isCartUpdating && s.updatingText)}>
              <b>{totalText}</b>
            </span>{" "}
          </p>
        </div>
        {catalogSource === "local" && !hasCatalogError && (
          <p>Тестовый каталог.</p>
        )}
        {!isPending && hasCatalogError && (
          <p>Не удалось проверить цены и наличие.</p>
        )}
        {!isPending && isReserveCatalog && (
          <p>Оформление недоступно при резервном каталоге.</p>
        )}
        {checkoutLimitMessage && <p>{checkoutLimitMessage}</p>}
        {checkoutAction === "unsupported" ? (
          <p role="status">
            Для оформления и повтора покупки нужен браузер с поддержкой Web
            Locks.
          </p>
        ) : isPending ? (
          <div role="status">
            {checkoutAction === "denied" ? (
              <p>У аккаунта нет права на оформление заказов.</p>
            ) : (
              <>
                <p>
                  {isSavingCart
                    ? "Повторите сохранение корзины."
                    : "Результат сохранённой покупки можно уточнить повторным запросом."}
                </p>
                <Button
                  className={s.checkoutBtn}
                  onClick={cartM.checkout}
                  disabled={!cartM.canResumeCheckout}
                  loading={cartM.isWorking}
                >
                  {isSavingCart
                    ? "Сохранить корзину"
                    : "Повторить попытку покупки"}
                </Button>
              </>
            )}
          </div>
        ) : checkoutAction === "denied" ? (
          <p role="status">У аккаунта нет права на оформление заказов.</p>
        ) : canSignIn ? (
          <Button
            className={s.checkoutBtn}
            to={authFormRoute(ROUTES.LOGIN, ROUTES.CART)}
          >
            Войти для оформления
          </Button>
        ) : needsCatalogRefreshForCheckout ? (
          <Button
            className={s.checkoutBtn}
            onClick={refreshAvailability}
            loading={isCheckingAvailability}
          >
            Проверить каталог
          </Button>
        ) : (
          <Button
            className={s.checkoutBtn}
            onClick={cartM.checkout}
            disabled={!canCheckout}
            loading={isCheckingAvailability || cartM.isWorking}
          >
            Оформить заказ
          </Button>
        )}
      </div>
    </aside>
  );
});
