import type { TSortKey, TProduct } from "../model/types";

const collator = new Intl.Collator("ru", {
  sensitivity: "base",
  numeric: true,
});

const compareText = (a: string, b: string) => collator.compare(a, b);

const COMPARATORS: Record<TSortKey, (a: TProduct, b: TProduct) => number> = {
  nameAsc: (a, b) => compareText(a.name, b.name),
  nameDesc: (a, b) => compareText(b.name, a.name),

  priceAsc: (a, b) =>
    a.unitPriceMinor - b.unitPriceMinor || compareText(a.name, b.name),
  priceDesc: (a, b) =>
    b.unitPriceMinor - a.unitPriceMinor || compareText(a.name, b.name),
};

export const getComparator = (key: TSortKey) => COMPARATORS[key] ?? (() => 0);
