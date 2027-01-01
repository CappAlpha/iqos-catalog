import clsx from "clsx";
import { observer } from "mobx-react-lite";
import type { ReactNode } from "react";

import { cartM } from "@/modules/cart";
import { ROUTES } from "@/shared/config/routes";
import { Button } from "@/shared/ui/Button";
import { CounterBtns } from "@/shared/ui/CounterBtns";

import { catalogM } from "../../model/catalogM";
import type { TProduct } from "../../model/types";

import s from "./AddCartButton.module.scss";

interface IProps {
  selectedProduct: TProduct;
  isPending?: boolean;
  className?: string;
  addLabel?: string;
  onConfirmVariant?: (() => void) | undefined;
}

export const AddCartButton = observer(
  ({
    selectedProduct,
    isPending = false,
    className,
    addLabel = "Добавить",
    onConfirmVariant,
  }: IProps) => {
    const {
      setQuantity,
      addToCart,
      getCartItem,
      getItemState,
      canModify,
      cartRecovery,
    } = cartM;

    const { variantId, available: isAvailable } = selectedProduct;
    const itemInCart = getCartItem(variantId);
    const buttonClassName = className ?? "";
    const {
      isAddPending,
      isIncLoading,
      isDecLoading,
      isRemoveLoading,
      isCountChanged,
      canChangeQuantity,
      canIncreaseQuantity,
    } = getItemState(variantId);

    let control: ReactNode;
    if (onConfirmVariant) {
      control = (
        <Button
          className={buttonClassName}
          onClick={onConfirmVariant}
          disabled={isPending}
        >
          Выбрать вариант
        </Button>
      );
    } else if (!isAvailable) {
      control = (
        <Button className={buttonClassName} disabled>
          Нет в наличии
        </Button>
      );
    } else if (cartRecovery !== null) {
      control = (
        <Button className={buttonClassName} to={ROUTES.CART}>
          {cartRecovery === "restore"
            ? "Восстановить корзину"
            : "Продолжить покупку"}
        </Button>
      );
    } else if (itemInCart) {
      control = (
        <CounterBtns
          className={clsx(s.counter, className)}
          quantity={itemInCart.quantity}
          isDecLoading={isDecLoading || isRemoveLoading}
          isIncLoading={isIncLoading}
          isCountChanged={isCountChanged}
          onDecrease={() => setQuantity(variantId, itemInCart.quantity - 1)}
          onIncrease={() => setQuantity(variantId, itemInCart.quantity + 1)}
          disabled={!canChangeQuantity || isPending}
          isIncreaseDisabled={!canIncreaseQuantity}
        />
      );
    } else {
      control = (
        <Button
          className={buttonClassName}
          loading={isAddPending}
          onClick={() =>
            addToCart(selectedProduct, {
              isFromCheckoutCatalog:
                catalogM.catalogQuery.data?.canCheckout ?? false,
            })
          }
          disabled={!canModify || isPending}
        >
          {addLabel}
        </Button>
      );
    }

    const isPrivate =
      cartM.ownerId !== null && !onConfirmVariant && isAvailable;

    return (
      <div
        className={isPrivate ? "auth-private" : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        {control}
      </div>
    );
  },
);
