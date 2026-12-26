import type { TFilterGroupKey, TSortKey } from "./types";

export const CATALOG_DEFAULT = {
  sort: "nameAsc" as TSortKey,
  page: 1,
  pageSize: 12,
};

export const SORT_OPTIONS: { id: TSortKey; label: string }[] = [
  { id: "nameAsc", label: "Название (A→Я)" },
  { id: "nameDesc", label: "Название (Я→A)" },
  { id: "priceAsc", label: "Сначала дешевле" },
  { id: "priceDesc", label: "Сначала дороже" },
];

export const FilterGroups = [
  { key: "devices", rootTitle: "Устройства", title: "Устройства" },
  { key: "sticks", rootTitle: "Стики", title: "Тип стиков" },
  {
    key: "accessories",
    rootTitle: "Аксессуары и комплектующие",
    title: "Аксессуары и комплектующие",
  },
] as const satisfies readonly {
  key: TFilterGroupKey;
  rootTitle: string;
  title: string;
}[];
