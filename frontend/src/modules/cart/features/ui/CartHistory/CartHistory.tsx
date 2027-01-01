import { observer } from "mobx-react-lite";
import { use, useLayoutEffect } from "react";

import { authFormRoute, useAuth } from "@/modules/auth";
import { ROUTES } from "@/shared/config/routes";
import { Button } from "@/shared/ui/Button";
import { Pagination } from "@/shared/ui/Pagination";

import { OrdersContext } from "../../model/orders-context";
import { HistoryCard } from "../HistoryCard";

import s from "./CartHistory.module.scss";

export const CartHistory = observer(() => {
  const { user, view } = useAuth();
  const orders = use(OrdersContext);
  const ownerId = user?.id;

  useLayoutEffect(() => {
    if (ownerId) return orders?.open();
  }, [orders, ownerId]);

  if (!orders) throw new Error("OrdersContext is missing");

  if (!ownerId) {
    if (view.status !== "guest") return null;

    return (
      <section className={s.root}>
        <h2 className={s.title}>История заказов</h2>
        <p>Войдите в аккаунт, чтобы увидеть свои заказы.</p>
        <Button to={authFormRoute(ROUTES.LOGIN, ROUTES.CART)} color="outline">
          Войти
        </Button>
      </section>
    );
  }

  const { state, page, totalPages, recentOrderId } = orders;
  const isCurrentOwner = ownerId === orders.ownerId;
  const isLoading =
    !isCurrentOwner || state.status === "idle" || state.status === "loading";

  return (
    <section className={`${s.private} auth-private`}>
      <h2 className={s.title}>История заказов</h2>
      {isLoading && (
        <p role="status">
          {isCurrentOwner && totalPages > 0
            ? `Загружаем заказы со страницы ${page}…`
            : "Загружаем историю заказов…"}
        </p>
      )}
      {isCurrentOwner && state.status === "denied" && (
        <p role="alert">У вашего аккаунта нет доступа к истории заказов.</p>
      )}
      {isCurrentOwner && state.status === "error" && (
        <div className={s.message}>
          <p role="alert">{state.message}</p>
          <Button onClick={orders.retry} color="outline">
            Повторить загрузку
          </Button>
        </div>
      )}
      {isCurrentOwner &&
        state.status === "ready" &&
        (state.items.length === 0 ? (
          <p>У вас пока нет заказов.</p>
        ) : (
          <div className={s.list} key={ownerId}>
            {state.items.map((order) => (
              <HistoryCard
                key={order.id}
                order={order}
                isNew={order.id === recentOrderId}
              />
            ))}
          </div>
        ))}
      {isCurrentOwner && (
        <Pagination
          page={page}
          totalPages={totalPages}
          onChange={orders.setPage}
          label="Страницы истории заказов"
        />
      )}
    </section>
  );
});
