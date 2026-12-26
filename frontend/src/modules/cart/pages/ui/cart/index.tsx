import { useEffect } from "react";

import { cartM } from "@/modules/cart/features/model/cartM";
import { CartBlock } from "@/modules/cart/features/ui/CartBlock";
import { CartHeader } from "@/modules/cart/features/ui/CartHeader";
import { CartHistory } from "@/modules/cart/features/ui/CartHistory";

import s from "./CartPage.module.scss";

const CartPage = () => {
  useEffect(() => {
    void cartM.checkStoredAvailability();
  }, []);

  return (
    <main className={s.root}>
      <CartHeader />
      <CartBlock />
      <CartHistory />
    </main>
  );
};

export default CartPage;
