import mindboxFeedUrl from "@/assets/feed/mindbox_feed.xml?url";

import type { TFilterGroupKey, TSortKey } from "./types";

export const RESERVE_FEED_URL = mindboxFeedUrl;
export const CATALOG_QUERY_KEY = ["catalog"] as const;

export const UNCAT_ID = "uncategorized" as const;
export const UNCAT_TITLE = "Без категории" as const;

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
