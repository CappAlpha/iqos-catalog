import clsx from "clsx";
import { observer } from "mobx-react-lite";

import { Button } from "@/shared/ui/Button";

import { cartM } from "../../model/cartM";

import s from "./CartHeader.module.scss";

export const CartHeader = observer(() => {
  const {
    isEmpty,
    isCartTransitioningToEmpty,
    isClearing,
    isInitialized,
    canModify,
    clearCart,
  } = cartM;

  return (
    <div className={s.root}>
      <h1 className={s.title}>Корзина</h1>
      {isInitialized && (!isEmpty || isCartTransitioningToEmpty) && (
        <Button
          className={clsx(s.clearBtn, cartM.ownerId && "auth-private")}
          onClick={clearCart}
          loading={isClearing}
          disabled={isEmpty || !canModify}
        >
          Очистить корзину
        </Button>
      )}
    </div>
  );
});
