import { expect, it } from "vitest";

import { buildProductGroups } from "../../features/lib/product-groups.util";
import type { TProduct } from "../../features/model/types";

const pack: TProduct = {
  productId: "BV004454",
  variantId: "pack",
  name: "Стики, пачка",
  description: null,
  unitPriceMinor: 21015,
  currencyId: "RUB",
  categoryId: "sticks",
  categoryTitle: null,
  pictureUrl: null,
  url: null,
  available: true,
};

it("сохраняет ключи пачки и блока при изменении порядка и цены", () => {
  const block = {
    ...pack,
    variantId: "block",
    name: "Стики, блок",
    unitPriceMinor: 200000,
  };
  const [before] = buildProductGroups([pack, block]);
  const [after] = buildProductGroups([
    block,
    { ...pack, unitPriceMinor: 200001 },
  ]);

  expect(after.id).toBe(before.id);
  expect(before.variants.map(({ variantId }) => variantId)).toEqual([
    "pack",
    "block",
  ]);
  expect(after.variants.map(({ variantId }) => variantId)).toEqual([
    "block",
    "pack",
  ]);
});

it("сохраняет ключ цветовой группы при исчезновении её первого варианта", () => {
  const black = {
    ...pack,
    productId: "001",
    variantId: "black",
    name: "Устройство, чёрный",
  };
  const white = {
    ...black,
    productId: "002",
    variantId: "white",
    name: "Устройство, белый",
  };
  const [before] = buildProductGroups([black, white]);
  const [after] = buildProductGroups([white]);

  expect(after.id).toBe(before.id);
  expect(after.variants.map(({ variantId }) => variantId)).toEqual(["white"]);
});
