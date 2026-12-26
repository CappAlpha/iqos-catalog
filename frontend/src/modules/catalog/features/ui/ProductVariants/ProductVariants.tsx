import type { IProductGroup } from "../../model/types";
import { VariantsColors } from "../VariantColors";
import { VariantsSizes } from "../VariantSizes";

interface IProps {
  productGroup: IProductGroup;
  selectedId: string | null;
  isPending: boolean;
  onSelect: (variantId: string) => void;
  onExpand?: () => void;
  forceShowAllColors?: boolean;
}

export const ProductVariants = ({
  productGroup,
  selectedId,
  isPending,
  onSelect,
  onExpand,
  forceShowAllColors,
}: IProps) => {
  const { type, variants } = productGroup;

  if (variants.length <= 1) {
    return null;
  }

  if (type === "color") {
    return (
      <VariantsColors
        variants={variants}
        selectedId={selectedId}
        isPending={isPending}
        onSelect={onSelect}
        onExpand={onExpand}
        forceShowAll={forceShowAllColors}
      />
    );
  }

  return (
    <VariantsSizes
      variants={variants}
      selectedId={selectedId}
      isPending={isPending}
      onSelect={onSelect}
    />
  );
};
