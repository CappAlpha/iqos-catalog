import clsx from "clsx";
import { observer } from "mobx-react-lite";
import { Suspense, useState } from "react";

import { formatPriceMinor } from "@/shared/lib/formatPrice";
import { PageLoader } from "@/shared/ui/PageLoader";

import { useVariantTransition } from "../../hooks/useVariantTransition";
import type { IProductGroup } from "../../model/types";
import { AddCartButton } from "../AddCartButton";
import { ProductImage } from "../ProductImage/ProductImage";
import { LazyProductModal, preloadProductModal } from "../ProductModal";
import { ProductVariants } from "../ProductVariants";

import s from "./ProductCard.module.scss";

interface IProps {
  productGroup: IProductGroup;
  selectedVariantId: string | undefined;
  onSelectVariant: (variantId: string) => void;
  loading: "eager" | "lazy";
}

export const ProductCard = observer(
  ({
    productGroup,
    selectedVariantId,
    onSelectVariant,
    loading,
  }: Readonly<IProps>) => {
    const { baseName, type, variants } = productGroup;

    const { selectedProduct, selectedId, isPending, handleSelect } =
      useVariantTransition(variants, selectedVariantId, onSelectVariant);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const previewProduct = selectedProduct ?? variants[0];
    if (!previewProduct) return null;

    const { unitPriceMinor, pictureUrl, categoryTitle } = previewProduct;
    const showSelectedColor = type === "color" && variants.length > 1;
    const confirmVariant = selectedProduct
      ? undefined
      : () => handleSelect(previewProduct.variantId);

    const onClose = (e?: MouseEvent | PointerEvent | KeyboardEvent) => {
      if ((e?.target as Element)?.closest(".toast-root")) {
        return;
      }
      setIsModalOpen(false);
    };

    return (
      <>
        <div
          className={s.root}
          onClick={() => setIsModalOpen(true)}
          onMouseEnter={preloadProductModal}
          onTouchStart={preloadProductModal}
        >
          <div className={s.imgWrap}>
            {isPending && <div className={s.imgWrapSkeleton} />}
            <ProductImage
              src={pictureUrl}
              alt={baseName}
              type={type}
              variantLabel={previewProduct.variantLabel}
              className={s.img}
              placeholderClassName={s.placeholder}
              loading={loading}
              fallbackNotice={
                <p className={s.imageDisclaimer}>
                  Изображение не загрузилось <br />
                  Отображается пример товара
                </p>
              }
            />
          </div>

          <div className={s.textWrap}>
            <h5 className={s.title}>
              <b>{baseName}</b>
            </h5>
            {showSelectedColor && (
              <h6 className={s.selectedColorName}>
                <span className={clsx(isPending && s.selectedSkeleton)} />
                {previewProduct.variantLabel}
              </h6>
            )}
            {categoryTitle && <p className={s.category}>{categoryTitle}</p>}
          </div>

          <div className={s.bottom}>
            <ProductVariants
              productGroup={productGroup}
              selectedId={selectedId}
              isPending={isPending}
              onSelect={handleSelect}
              onExpand={() => setIsModalOpen(true)}
            />

            <div className={s.bottomWrap}>
              <b className={clsx(s.price, isPending && s.priceSkeleton)}>
                {formatPriceMinor(unitPriceMinor)}
              </b>

              <AddCartButton
                selectedProduct={previewProduct}
                isPending={isPending}
                onConfirmVariant={confirmVariant}
              />
            </div>
          </div>
        </div>

        {isModalOpen && (
          <Suspense fallback={<PageLoader hasOverlay />}>
            <LazyProductModal
              productGroup={productGroup}
              previewProduct={previewProduct}
              selectedId={selectedId}
              isPending={isPending}
              onSelect={handleSelect}
              onConfirmVariant={confirmVariant}
              onClose={onClose}
            />
          </Suspense>
        )}
      </>
    );
  },
);
