import { catalogM } from "../model/catalogM";
import { CATALOG_DEFAULT, SORT_OPTIONS } from "../model/constants";
import type { TSortKey } from "../model/types";

const normalizeSort = (value: string | null): TSortKey => {
  const option = SORT_OPTIONS.find(({ id }) => id === value);
  return option?.id ?? CATALOG_DEFAULT.sort;
};

const normalizePage = (value: string | null) => {
  const page = Number.parseInt(value ?? "", 10);
  return Number.isSafeInteger(page) && page >= 1 ? page : CATALOG_DEFAULT.page;
};

const parseCategoryIds = (value: string | null): string[] =>
  value
    ?.split(",")
    .map((id) => id.trim())
    .filter(Boolean) ?? [];

export const applyCatalogSearchParams = (searchParams: URLSearchParams) => {
  catalogM.applyRouteFilters(
    new Set(parseCategoryIds(searchParams.get("cat"))),
    normalizeSort(searchParams.get("sort")),
    normalizePage(searchParams.get("page")),
  );
};

export function updateCatalogSearchParams(
  search: string,
  categoryIds: string,
  sort: TSortKey,
  page: number,
): URLSearchParams | null {
  const params = new URLSearchParams(search);
  const current = params.toString();
  const updates = {
    cat: parseCategoryIds(categoryIds).join(",") || null,
    sort: sort === CATALOG_DEFAULT.sort ? null : sort,
    page: page > CATALOG_DEFAULT.page ? String(page) : null,
  };

  for (const [key, value] of Object.entries(updates)) {
    if (params.get(key) === value) continue;

    if (value === null) {
      params.delete(key);
    } else {
      params.set(key, value);
    }
  }

  return params.toString() === current ? null : params;
}
