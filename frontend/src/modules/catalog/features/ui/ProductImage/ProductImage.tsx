import clsx from "clsx";
import { useState, type ReactNode } from "react";

import type { IProductGroup } from "../../model/types";
import { ProductPlaceholder } from "./product-placeholder.ui";

import s from "./ProductImage.module.scss";

interface IProductImageProps {
  src: string | null;
  alt: string;
  type: IProductGroup["type"];
  variantLabel: string;
  className: string;
  placeholderClassName: string;
  loading?: "eager" | "lazy" | undefined;
  fallbackNotice: ReactNode;
}

type TLoadableProductImageProps = Pick<
  IProductImageProps,
  "alt" | "className" | "loading"
> & {
  src: string;
  onError: () => void;
};

const LoadableProductImage = ({
  src,
  alt,
  className,
  loading,
  onError,
}: TLoadableProductImageProps) => {
  const [isLoaded, setIsLoaded] = useState(false);

  return (
    <>
      {!isLoaded && <div className={clsx(className, s.skeleton)} />}
      <img
        ref={(imgNode) => {
          if (imgNode?.complete && imgNode.naturalWidth > 0 && !isLoaded) {
            setIsLoaded(true);
          }
        }}
        className={clsx(className, s.image, isLoaded && s.imageLoaded)}
        src={src}
        alt={alt}
        loading={loading}
        fetchPriority={loading === "eager" ? "high" : "auto"}
        decoding="async"
        onLoad={() => setIsLoaded(true)}
        onError={onError}
      />
    </>
  );
};

export const ProductImage = ({
  src,
  alt,
  type,
  variantLabel,
  className,
  placeholderClassName,
  loading,
  fallbackNotice,
}: IProductImageProps) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) {
    return (
      <>
        <ProductPlaceholder
          type={type}
          variantLabel={variantLabel}
          className={placeholderClassName}
        />
        {fallbackNotice}
      </>
    );
  }

  return (
    <LoadableProductImage
      key={src}
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      onError={() => setFailedSrc(src)}
    />
  );
};
