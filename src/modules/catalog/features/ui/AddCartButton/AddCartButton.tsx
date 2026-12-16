import clsx from "clsx";
import { observer } from "mobx-react-lite";
import type { ReactNode } from "react";

import { cartM } from "@/modules/cart/features/model/cartM";
import { Button } from "@/shared/ui/Button";
import { CounterBtns } from "@/shared/ui/CounterBtns";

import type { TProduct } from "../../model/types";

import s from "./AddCartButton.module.scss";

interface IProps {
  selectedProduct: TProduct;
  isPending?: boolean;
  className?: string;
  addLabel?: string;
}

export const AddCartButton = observer(
  ({
    selectedProduct,
    isPending = false,
    className,
    addLabel = "Добавить",
  }: IProps) => {
    const {
      setQuantity,
      addToCart,
      getCartItem,
      getItemState,
      canModify,
      isProductAvailable,
    } = cartM;

    const { id } = selectedProduct;
    const itemInCart = getCartItem(id);
    const isAvailable = isProductAvailable(selectedProduct);
    const buttonClassName = className ?? "";
    const {
      isAddLoading,
      isIncLoading,
      isDecLoading,
      isRemoveLoading,
      isCountChanged,
      canChangeQuantity,
    } = getItemState(id);

    let control: ReactNode;
    if (!isAvailable) {
      control = (
        <Button className={buttonClassName} disabled>
          Нет в наличии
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
          onDecrease={() => setQuantity(id, itemInCart.quantity - 1)}
          onIncrease={() => setQuantity(id, itemInCart.quantity + 1)}
          disabled={!canChangeQuantity || isPending}
        />
      );
    } else {
      control = (
        <Button
          className={buttonClassName}
          loading={!canModify || isAddLoading}
          onClick={() => addToCart(selectedProduct)}
          disabled={!canModify || isPending}
        >
          {addLabel}
        </Button>
      );
    }

    return <div onClick={(event) => event.stopPropagation()}>{control}</div>;
  },
);
