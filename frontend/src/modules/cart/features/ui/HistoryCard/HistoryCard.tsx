import clsx from "clsx";
import { useState } from "react";

import { formatPriceMinor } from "@/shared/lib/formatPrice";
import { Button } from "@/shared/ui/Button";

import type { TOrder } from "../../model/types";

import s from "./HistoryCard.module.scss";

interface IHistoryCardProps {
  order: TOrder;
  isNew?: boolean;
}

export const HistoryCard = ({ order, isNew = false }: IHistoryCardProps) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className={clsx(s.root, isNew && s.cardIntro)}>
      <div className={s.left}>
        <p className={s.title}>
          <b>Заказ #{order.id}</b>
        </p>
        <p className={s.date}>
          {new Date(order.date).toLocaleDateString("ru-RU")}
        </p>
      </div>

      <div className={s.right}>
        <div className={s.total}>
          <p>
            <b>
              Сумма: <span>{formatPriceMinor(order.totalPriceMinor)}</span>
            </b>
          </p>
        </div>
        <Button
          className={s.detailsBtn}
          color="outline"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? "Свернуть" : "Подробнее"}
        </Button>
      </div>

      <div className={clsx(s.itemsWrapper, expanded && s.itemsWrapperOpen)}>
        <div className={s.items}>
          {order.items.map(({ variantId, name, quantity }) => (
            <div key={variantId} className={s.item}>
              <span>{name}</span>
              <span className={s.line} />
              <span>x{quantity}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
