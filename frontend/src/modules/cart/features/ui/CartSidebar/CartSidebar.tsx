import clsx from "clsx";
import { observer } from "mobx-react-lite";

import { authFormRoute, useAuth } from "@/modules/auth";
import { ROUTES } from "@/shared/config/routes";
import { formatPriceMinor } from "@/shared/lib/formatPrice";
import { pluralize } from "@/shared/lib/pluralize";
import { Button } from "@/shared/ui/Button";

import { cartM } from "../../model/cartM";

import s from "./CartSidebar.module.scss";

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
    needsCatalogCheck,
    checkoutLimitMessage,
    hasCatalogError,
  } = cartM;

  const priceText = formatPriceMinor(totalPriceMinor);
  const pluralizeItems = pluralize("товар", "товара", "товаров");
  const isPending = cartM.pendingAttempt !== null;
  const canSignIn =
    auth.view.status === "guest" ||
    auth.view.status === "expired" ||
    auth.view.status === "blocked" ||
    auth.view.status === "restore-required";
  const showRetry =
    !isPending && (isReserveCatalog || hasCatalogError || needsCatalogCheck);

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
          <p>
            <span className={clsx(isCartUpdating && s.updatingText)}>
              {priceText}
            </span>{" "}
          </p>
        </div>
        <div className={s.summaryTotal}>
          <p>
            <b>Итого</b>
          </p>
          <p>
            <span className={clsx(isCartUpdating && s.updatingText)}>
              <b>{priceText}</b>
            </span>{" "}
          </p>
        </div>
        {catalogSource === "local" && !hasCatalogError && (
          <p>Тестовый каталог.</p>
        )}
        {hasCatalogError && <p>Не удалось проверить цены и наличие.</p>}
        {isReserveCatalog && (
          <p>Оформление недоступно при резервном каталоге.</p>
        )}
        {checkoutLimitMessage && <p>{checkoutLimitMessage}</p>}
        {isPending ? (
          <div role="status">
            {cartM.isCheckoutDenied ? (
              <p>У аккаунта нет права на оформление заказов.</p>
            ) : (
              <>
                <p>
                  {cartM.needsCheckoutSync
                    ? "Повторите сохранение корзины."
                    : "Результат сохранённой покупки можно уточнить повторным запросом."}
                </p>
                <Button
                  className={s.checkoutBtn}
                  onClick={cartM.checkout}
                  disabled={!cartM.canResumeCheckout}
                  loading={cartM.isWorking}
                >
                  {cartM.needsCheckoutSync
                    ? "Сохранить корзину"
                    : "Повторить попытку покупки"}
                </Button>
              </>
            )}
          </div>
        ) : cartM.isCheckoutDenied ? (
          <p role="status">У аккаунта нет права на оформление заказов.</p>
        ) : canSignIn ? (
          <Button
            className={s.checkoutBtn}
            to={authFormRoute(ROUTES.LOGIN, ROUTES.CART)}
          >
            Войти для оформления
          </Button>
        ) : showRetry ? (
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
