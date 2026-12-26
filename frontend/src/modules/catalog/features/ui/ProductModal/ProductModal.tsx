import clsx from "clsx";
import { useId, useRef } from "react";

import { useEscapeKey } from "@/shared/hooks/useEscapeKey";
import { useOutsideClick } from "@/shared/hooks/useOutsideClick";
import { useScrollBlock } from "@/shared/hooks/useScrollBlock";
import { formatPriceMinor } from "@/shared/lib/formatPrice";

import type { IProductGroup } from "../../model/types";
import { AddCartButton } from "../AddCartButton";
import { ProductImage } from "../ProductImage/ProductImage";
import { ProductVariants } from "../ProductVariants";
import { AnimatedHeight } from "./AnimatedHeight";
import { ProductDescription } from "./ProductDescription";

import s from "./ProductModal.module.scss";

interface IModalProps {
  productGroup: IProductGroup;
  previewProduct: IProductGroup["variants"][number];
  selectedId: string | null;
  isPending: boolean;
  onSelect: (variantId: string) => void;
  onConfirmVariant?: (() => void) | undefined;
  onClose: (e?: MouseEvent | PointerEvent | KeyboardEvent) => void;
}

export const ProductModal = ({
  productGroup,
  previewProduct,
  selectedId,
  isPending,
  onSelect,
  onConfirmVariant,
  onClose,
}: IModalProps) => {
  const { baseName, type, variants } = productGroup;
  const {
    name,
    description,
    pictureUrl,
    categoryTitle,
    unitPriceMinor,
    variantLabel,
    available: isAvailable,
  } = previewProduct;
  const hasVariants = variants.length > 1;
  const showDetails = hasVariants || Boolean(description);
  const isVariantLabelLoading = type === "color" && isPending;

  const titleId = useId();
  const modalRef = useRef<HTMLDivElement>(null);

  useScrollBlock(true);
  useOutsideClick(onClose, modalRef);
  useEscapeKey(onClose);

  return (
    <div className={s.root}>
      <div
        className={s.modal}
        ref={modalRef}
        role="dialog"
        aria-labelledby={titleId}
      >
        <button
          className={s.closeBtn}
          type="button"
          aria-label="Закрыть карточку"
          onClick={() => onClose()}
        />

        <div className={s.scrollArea}>
          <div className={s.content} aria-busy={isPending}>
            <header className={s.heading}>
              {categoryTitle && <p className={s.category}>{categoryTitle}</p>}
              <h2 className={s.title} id={titleId}>
                {hasVariants ? baseName : name}
              </h2>
              <p className={clsx(s.stock, isAvailable && s.inStock)}>
                {isAvailable ? "В наличии" : "Нет в наличии"}
              </p>
            </header>

            <div className={s.imageBlock}>
              <div className={s.imageFrame}>
                <ProductImage
                  src={pictureUrl}
                  alt={name}
                  type={type}
                  variantLabel={variantLabel}
                  className={s.img}
                  placeholderClassName={s.placeholder}
                  loading="eager"
                  fallbackNotice={
                    <p className={s.imageDisclaimer}>
                      Изображение недоступно. Показан пример товара.
                    </p>
                  }
                />
                {isPending && <div className={s.imgSkeleton} />}
              </div>
            </div>

            {showDetails && (
              <div className={s.details}>
                {hasVariants && (
                  <div className={s.variants}>
                    <AnimatedHeight>
                      <p className={s.variantLabel}>
                        <span>{type === "color" ? "Цвет" : "Формат"}</span>{" "}
                        <b
                          className={clsx(
                            s.variantValue,
                            isVariantLabelLoading && s.textSkeleton,
                          )}
                        >
                          {variantLabel}
                        </b>
                      </p>
                    </AnimatedHeight>
                    <ProductVariants
                      productGroup={productGroup}
                      selectedId={selectedId}
                      isPending={isPending}
                      onSelect={onSelect}
                      forceShowAllColors
                    />
                  </div>
                )}

                <AnimatedHeight>
                  {description && (
                    <div className={s.descriptionWrap}>
                      <h3>О товаре</h3>
                      <ProductDescription description={description} />
                    </div>
                  )}
                </AnimatedHeight>
              </div>
            )}
          </div>
        </div>

        <footer className={s.footer}>
          <div className={s.priceWrap}>
            <b className={clsx(s.priceValue, isPending && s.textSkeleton)}>
              {formatPriceMinor(unitPriceMinor)}
            </b>
            <span className={s.priceUnit}>за единицу</span>
          </div>
          <div className={s.cartAction}>
            <AddCartButton
              className={s.cartControl}
              selectedProduct={previewProduct}
              isPending={isPending}
              onConfirmVariant={onConfirmVariant}
              addLabel="В корзину"
            />
          </div>
        </footer>
      </div>
    </div>
  );
};
