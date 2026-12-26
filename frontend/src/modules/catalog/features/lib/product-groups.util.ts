import type { IProductGroup, TProduct } from "../model/types";

const SIZE_VARIANT_REGEX = /(стик|картридж)/i;
const BLOCK_REGEX = /блок/i;
const CLEAN_NAME_REGEX = /,?\s*(пачка|блок.*)/i;

function parseVariant({ productId, name }: TProduct) {
  if (SIZE_VARIANT_REGEX.test(name)) {
    return {
      type: "size" as const,
      groupId: `size:${productId}`,
      variantLabel: BLOCK_REGEX.test(name) ? "Блок" : "Пачка",
      baseName: name.replace(CLEAN_NAME_REGEX, "").trim(),
    };
  }

  const [baseName, variantLabel = "Стандарт"] = name.split(/\s*,\s*/);
  return {
    type: "color" as const,
    groupId: `color:${baseName}`,
    variantLabel,
    baseName,
  };
}

export function buildProductGroups(products: TProduct[]): IProductGroup[] {
  const parsedProducts = products.map((product) => ({
    product,
    variant: parseVariant(product),
  }));
  const groups = Map.groupBy(parsedProducts, ({ variant }) => variant.groupId);

  return Array.from(groups, ([id, items]) => {
    const { baseName, type } = items[0].variant;
    const orderedItems =
      type === "size"
        ? items.toSorted(
            (a, b) => a.product.unitPriceMinor - b.product.unitPriceMinor,
          )
        : items;

    const variants = orderedItems.map(({ product, variant }) => ({
      ...product,
      variantLabel: variant.variantLabel,
    }));

    return { id, baseName, type, variants };
  });
}
