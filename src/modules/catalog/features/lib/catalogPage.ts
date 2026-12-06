import { catalogM } from "../model/catalogM";
import { CATALOG_DEFAULT, SORT_OPTIONS } from "../model/constants";
import type { TSortKey } from "../model/types";

const normalizeSort = (v: string | null): TSortKey => {
  if (v && SORT_OPTIONS.some((opt) => opt.id === v)) return v as TSortKey;
  return CATALOG_DEFAULT.sort;
};

const normalizePage = (v: string | null) => {
  const n = Number.parseInt(v ?? "", 10);
  return n >= 1 ? n : CATALOG_DEFAULT.page;
};

export const getCleanCatsParam = (
  catsStr: string | null | undefined,
): string | null => {
  if (!catsStr) return null;

  const clean = catsStr
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .join(",");

  return clean || null;
};

export const applyCatalogSearchParams = (searchParams: URLSearchParams) => {
  const cats = getCleanCatsParam(searchParams.get("cat"));
  catalogM.applyRouteFilters(
    new Set(cats?.split(",")),
    normalizeSort(searchParams.get("sort")),
    normalizePage(searchParams.get("page")),
  );
};
