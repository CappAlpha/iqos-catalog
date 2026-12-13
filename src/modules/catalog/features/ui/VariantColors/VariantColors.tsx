import clsx from "clsx";

import { useViewport } from "@/shared/hooks/useViewport";
import { Button } from "@/shared/ui/Button";

import { getColorHex } from "../../lib/getColorHex";
import type { IProductGroup } from "../../model/types";

import s from "./VariantColors.module.scss";

const MAX_VISIBLE_COLORS = 7;

interface IProps {
  variants: IProductGroup["variants"];
  selectedIdx: number;
  isPending: boolean;
  onSelect: (idx: number) => void;
  onExpand?: (() => void) | undefined;
  forceShowAll?: boolean | undefined;
}

export const VariantsColors = ({
  variants,
  selectedIdx,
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
      {variants.map(({ id, variantLabel }, idx) => {
        const isHidden = hasMore && idx >= MAX_VISIBLE_COLORS;

        return (
          <button
            key={id}
            type="button"
            className={clsx(
              s.colorBtn,
              selectedIdx === idx && s.activeColor,
              isHidden && s.hiddenColor,
            )}
            style={{ backgroundColor: getColorHex(variantLabel) }}
            onClick={() => onSelect(idx)}
            disabled={isPending}
            aria-label={`Выбрать цвет: ${variantLabel}`}
            aria-pressed={selectedIdx === idx}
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
