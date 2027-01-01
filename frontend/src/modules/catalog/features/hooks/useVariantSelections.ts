import { useState } from "react";

export const useVariantSelections = () => {
  const [selectedVariants, setSelectedVariants] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());

  const selectVariant = (groupId: string, variantId: string) => {
    setSelectedVariants((variants) =>
      new Map(variants).set(groupId, variantId),
    );
  };

  return { selectedVariants, selectVariant };
};
