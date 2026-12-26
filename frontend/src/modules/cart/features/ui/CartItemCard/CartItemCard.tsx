import clsx from "clsx";
import { observer } from "mobx-react-lite";
import { useState } from "react";

import { TrashIcon } from "@/assets/icons";
import { formatPriceMinor } from "@/shared/lib/formatPrice";
import { Button } from "@/shared/ui/Button";
import { CounterBtns } from "@/shared/ui/CounterBtns";
import { ImagePlaceholder } from "@/shared/ui/ImagePlaceholder";

import { cartItemKey } from "../../lib/cart-catalog.util";
import { cartM } from "../../model/cartM";
import type { TCartItem } from "../../model/types";

import s from "./CartItemCard.module.scss";

interface IProps {
  item: TCartItem;
}

export const CartItemCard = observer(({ item }: IProps) => {
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const {
    product: { pictureUrl, name, categoryTitle, variantId },
    quantity,
  } = item;

  const {
    removeFromCart,
    setQuantity,
    getItemState,
    getItemAvailability,
    getItemPriceMinor,
    changedVariantIds,
  } = cartM;
  const id = cartItemKey(item);
  const availability = getItemAvailability(item);
  const isAvailable = availability === "available";
  const canAdjustQuantity =
    isAvailable || (availability === "unconfirmed" && variantId !== null);
  const priceMinor = isAvailable ? getItemPriceMinor(item) : undefined;
  const statusText = {
    available: null,
    unavailable: "Нет в наличии",
    unconfirmed: "Цена и наличие не подтверждены",
    "needs-selection": "Выберите товар заново в каталоге",
  }[availability];

  const hasImageError = pictureUrl !== null && failedImageUrl === pictureUrl;

  const {
    isIncLoading,
    isDecLoading,
    isAddLoading,
    isRemoveLoading,
    isCountChanged,
    canChangeQuantity,
    canIncreaseQuantity,
  } = getItemState(id);

  return (
    <div
      className={clsx(
        s.root,
        isAddLoading && s.cardAdding,
        isRemoveLoading && s.cardRemoving,
        !isAvailable && s.unavailable,
      )}
    >
      <div className={clsx(s.imgWrap, !isAvailable && s.unavailable)}>
        {pictureUrl && !hasImageError ? (
          <img
            className={s.img}
            src={pictureUrl}
            alt={name}
            loading="lazy"
            onError={() => setFailedImageUrl(pictureUrl)}
          />
        ) : (
          <ImagePlaceholder className={s.placeholder} />
        )}
      </div>

      <div className={s.info}>
        <div className={clsx(s.header, !isAvailable && s.unavailable)}>
          <h5 className={s.title}>
            <b>{name}</b>
          </h5>
          {categoryTitle && <p className={s.category}>{categoryTitle}</p>}
        </div>

        <div className={s.controlsContainer}>
          {statusText && (
            <p className={s.unavailableLabel}>
              <b>{statusText}</b>
            </p>
          )}
          {isAvailable && changedVariantIds.has(id) && (
            <span className={s.unavailableLabel}>
              Цена или наличие обновились
            </span>
          )}
          {canAdjustQuantity ? (
            <>
              <CounterBtns
                quantity={quantity}
                isDecLoading={isDecLoading}
                isIncLoading={isIncLoading}
                isCountChanged={isCountChanged}
                onDecrease={() => setQuantity(id, quantity - 1)}
                onIncrease={() => setQuantity(id, quantity + 1)}
                disabled={!canChangeQuantity}
                isIncreaseDisabled={!canIncreaseQuantity}
                className={s.counter}
              />

              {priceMinor !== undefined && (
                <b className={clsx(s.price, isCountChanged && s.updatingText)}>
                  {formatPriceMinor(priceMinor * quantity)}
                </b>
              )}
            </>
          ) : (
            <span aria-label={`Количество: ${quantity}`}>×{quantity}</span>
          )}

          <Button
            className={s.deleteBtn}
            onClick={() => removeFromCart(id)}
            color="transparent"
            aria-label="Удалить из корзины"
            loading={isRemoveLoading}
            disabled={!canChangeQuantity}
          >
            <TrashIcon />
          </Button>
        </div>
      </div>
    </div>
  );
});
