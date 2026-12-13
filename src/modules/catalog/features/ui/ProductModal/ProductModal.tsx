import clsx from "clsx";
import { observer } from "mobx-react-lite";
import { useId, useRef, useState } from "react";

import { cartM } from "@/modules/cart/features/model/cartM";
import { useOnButtonDown } from "@/shared/hooks/useOnButtonDown";
import { useOutsideClick } from "@/shared/hooks/useOutsideClick";
import { useScrollBlock } from "@/shared/hooks/useScrollBlock";
import { formatPrice } from "@/shared/lib/formatPrice";

import type { IProductGroup } from "../../model/types";
import { AddCartButton } from "../AddCartButton";
import { ProductImage } from "../ProductImage/ProductImage";
import { ProductVariants } from "../ProductVariants";
import { AnimatedHeight } from "./AnimatedHeight";

import s from "./ProductModal.module.scss";

interface IModalProps {
  productGroup: IProductGroup;
  selectedIdx: number;
  isPending: boolean;
  onSelect: (idx: number) => void;
  onClose: (e?: MouseEvent | PointerEvent | KeyboardEvent) => void;
}

export const ProductModal = observer(
  ({
    productGroup,
    selectedIdx,
    isPending,
    onSelect,
    onClose,
  }: IModalProps) => {
    const { baseName, type, variants } = productGroup;
    const selectedProduct = variants[selectedIdx];
    const {
      name,
      description,
      pictureUrl,
      categoryTitle,
      price,
      variantLabel,
    } = selectedProduct;
    const hasVariants = variants.length > 1;
    const isAvailable = cartM.isProductAvailable(selectedProduct);

    const titleId = useId();
    const modalRef = useRef<HTMLDivElement>(null);
    const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
    const isImageFallback = !pictureUrl || failedImageUrl === pictureUrl;

    useScrollBlock(true);
    useOutsideClick(onClose, modalRef);
    useOnButtonDown("Escape", onClose);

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
                    key={pictureUrl}
                    src={pictureUrl}
                    alt={name}
                    type={type}
                    variantLabel={variantLabel}
                    className={s.img}
                    placeholderClassName={s.placeholder}
                    loading="eager"
                    isFallback={isImageFallback}
                    onError={() => setFailedImageUrl(pictureUrl)}
                  />
                  {isImageFallback && (
                    <p className={s.imageDisclaimer}>
                      Изображение недоступно. Показан пример товара.
                    </p>
                  )}
                  {isPending && <div className={s.imgSkeleton} />}
                </div>
              </div>

              {(hasVariants || description) && (
                <div className={s.details}>
                  {hasVariants && (
                    <div className={s.variants}>
                      <AnimatedHeight>
                        <p className={s.variantLabel}>
                          <span>{type === "color" ? "Цвет" : "Формат"}</span>{" "}
                          <b
                            className={clsx(
                              s.variantValue,
                              type === "color" && isPending && s.textSkeleton,
                            )}
                          >
                            {variantLabel}
                          </b>
                        </p>
                      </AnimatedHeight>
                      <ProductVariants
                        productGroup={productGroup}
                        selectedIdx={selectedIdx}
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
                        <div
                          // eslint-disable-next-line @eslint-react/dom-no-dangerously-set-innerhtml
                          dangerouslySetInnerHTML={{ __html: description }}
                        />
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
                {formatPrice(price)}
              </b>
              <span className={s.priceUnit}>за единицу</span>
            </div>
            <div className={s.cartAction}>
              <AddCartButton
                className={s.cartControl}
                selectedProduct={selectedProduct}
                isPending={isPending}
                addLabel="В корзину"
              />
            </div>
          </footer>
        </div>
      </div>
    );
  },
);
