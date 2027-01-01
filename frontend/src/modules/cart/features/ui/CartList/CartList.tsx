import { observer } from "mobx-react-lite";

import { cartItemKey } from "../../lib/cart-catalog.util";
import { cartM } from "../../model/cartM";
import { CartItemCard } from "../CartItemCard";

import s from "./CartList.module.scss";

export const CartList = observer(() => {
  const { displayedItems } = cartM;

  return (
    <div className={s.root}>
      {displayedItems.map((item) => (
        <CartItemCard key={cartItemKey(item)} item={item} />
      ))}
    </div>
  );
});
