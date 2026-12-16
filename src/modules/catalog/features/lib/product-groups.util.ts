import type { IProductGroup, TProduct } from "../model/types";

const SIZE_VARIANT_REGEX = /(стик|картридж)/i;
const BLOCK_REGEX = /блок/i;
const CLEAN_NAME_REGEX = /,?\s*(пачка|блок.*)/i;

function parseVariant({ id, name }: TProduct) {
  if (SIZE_VARIANT_REGEX.test(name)) {
    return {
      type: "size" as const,
      groupId: id,
      variantLabel: BLOCK_REGEX.test(name) ? "Блок" : "Пачка",
      baseName: name.replace(CLEAN_NAME_REGEX, "").trim(),
    };
  }

  const [baseName, variantLabel = "Стандарт"] = name.split(/\s*,\s*/);
  return {
    type: "color" as const,
    groupId: baseName,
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

  return Array.from(groups.values(), (items) => {
    const { baseName, type } = items[0].variant;
    const orderedItems =
      type === "size"
        ? items.toSorted(
            (a, b) => (a.product.price ?? 0) - (b.product.price ?? 0),
          )
        : items;

    // The feed can reuse an ID across variants, and the cart stores the resulting variant IDs.
    const variants = orderedItems.map(({ product, variant }, index) => ({
      ...product,
      variantLabel: variant.variantLabel,
      originalId: product.id,
      id: `${product.id}_${index}`,
    }));

    return { id: items[0].product.id, baseName, type, variants };
  });
}
