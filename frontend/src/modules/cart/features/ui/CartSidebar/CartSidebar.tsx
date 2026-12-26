import clsx from "clsx";
import { observer } from "mobx-react-lite";

import { catalogQuery } from "@/modules/catalog";
import { formatPriceMinor } from "@/shared/lib/formatPrice";
import { pluralize } from "@/shared/lib/pluralize";
import { Button } from "@/shared/ui/Button";

import { cartM } from "../../model/cartM";

import s from "./CartSidebar.module.scss";

export const CartSidebar = observer(() => {
  const {
    totalPriceMinor,
    uniqueItemsCount,
    totalItems,
    checkout,
    isCartUpdating,
    isCheckingAvailability,
    hasAvailableItems,
    isReserveCatalog,
    catalogSource,
    catalogCanCheckout,
    refreshAvailability,
  } = cartM;

  const { isFetching, isError } = catalogQuery;
  const priceText = formatPriceMinor(totalPriceMinor);
  const pluralizeItems = pluralize("товар", "товара", "товаров");
  const canCheckout =
    hasAvailableItems && catalogCanCheckout && !isError && !isFetching;
  const showRetry = isReserveCatalog || isError;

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
        {catalogSource === "local" && !isError && <p>Тестовый каталог.</p>}
        {isError && <p>Не удалось проверить цены и наличие.</p>}
        {isReserveCatalog && (
          <p>Оформление недоступно при резервном каталоге.</p>
        )}
        {showRetry ? (
          <Button
            className={s.checkoutBtn}
            onClick={refreshAvailability}
            loading={isFetching || isCheckingAvailability}
          >
            Проверить каталог
          </Button>
        ) : (
          <Button
            className={s.checkoutBtn}
            onClick={checkout}
            disabled={!canCheckout}
            loading={isFetching || isCheckingAvailability}
          >
            Оформить заказ
          </Button>
        )}
      </div>
    </aside>
  );
});
