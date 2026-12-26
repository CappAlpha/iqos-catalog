import clsx from "clsx";

import { Button } from "@/shared/ui/Button";

import type { IProductGroup } from "../../model/types";

import s from "./VariantSizes.module.scss";

interface IProps {
  variants: IProductGroup["variants"];
  selectedId: string | null;
  isPending: boolean;
  onSelect: (variantId: string) => void;
}

export const VariantsSizes = ({
  variants,
  selectedId,
  isPending,
  onSelect,
}: IProps) => (
  <div className={s.root} onClick={(e) => e.stopPropagation()}>
    {variants.map(({ variantId, variantLabel }) => (
      <Button
        key={variantId}
        className={clsx(
          s.variantBtn,
          selectedId === variantId && s.activeVariant,
        )}
        onClick={() => onSelect(variantId)}
        disabled={selectedId === variantId || isPending}
      >
        {variantLabel}
      </Button>
    ))}
  </div>
);
