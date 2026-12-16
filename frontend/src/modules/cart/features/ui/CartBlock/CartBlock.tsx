import clsx from "clsx";
import { observer } from "mobx-react-lite";

import { ROUTES } from "@/shared/config/routes";
import { Button } from "@/shared/ui/Button";

import { cartM } from "../../model/cartM";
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
      {isEmpty && !isCartTransitioningToEmpty ? (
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
