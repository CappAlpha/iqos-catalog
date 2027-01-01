import clsx from "clsx";

import { useViewport } from "@/shared/hooks/useViewport";
import { Button } from "@/shared/ui/Button";

import { getColorHex } from "../../lib/getColorHex";
import type { IProductGroup } from "../../model/types";

import s from "./VariantColors.module.scss";

const MAX_VISIBLE_COLORS = 7;

interface IProps {
  variants: IProductGroup["variants"];
  selectedId: string | null;
  isPending: boolean;
  onSelect: (variantId: string) => void;
  onExpand?: (() => void) | undefined;
  forceShowAll?: boolean | undefined;
}

export const VariantsColors = ({
  variants,
  selectedId,
  isPending,
  onSelect,
  onExpand,
  forceShowAll,
}: IProps) => {
  const { isMobileM } = useViewport();
  const hasMore =
    !forceShowAll && !isMobileM && variants.length > MAX_VISIBLE_COLORS;

  return (
    <div
      className={clsx(s.root, forceShowAll && s.fullPalette)}
      onClick={(e) => e.stopPropagation()}
      role="group"
      aria-label="Цвет"
    >
      {variants.map(({ variantId, variantLabel }, idx) => {
        const isHidden = hasMore && idx >= MAX_VISIBLE_COLORS;
        const isSelected = selectedId === variantId;

        return (
          <button
            key={variantId}
            type="button"
            className={clsx(
              s.colorBtn,
              isSelected && s.activeColor,
              isHidden && s.hiddenColor,
            )}
            style={{ backgroundColor: getColorHex(variantLabel) }}
            onClick={() => onSelect(variantId)}
            disabled={isPending}
            aria-label={`Выбрать цвет: ${variantLabel}`}
            aria-pressed={isSelected}
          />
        );
      })}

      {hasMore && (
        <Button className={s.moreColorsBtn} onClick={onExpand}>
          <b>+{variants.length - MAX_VISIBLE_COLORS}</b>
        </Button>
      )}
    </div>
  );
};
