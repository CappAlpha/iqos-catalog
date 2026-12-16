import { makeAutoObservable, observable, runInAction } from "mobx";
import { Query } from "mobx-tanstack-query";
import { queryClient } from "mobx-tanstack-query/preset";

import { cartM } from "@/modules/cart/features/model/cartM";

import { fetchCatalog } from "../api/fetchCatalog";
import {
  buildCategoryFilters,
  buildChildrenMap,
  collectCategoryIdsWithDescendants,
  mergeCategoriesByTitle,
} from "../lib/catalog-categories.util";
import { getComparator } from "../lib/comparators";
import { buildProductGroups } from "../lib/product-groups.util";
import { CATALOG_DEFAULT, CATALOG_QUERY_KEY, UNCAT_ID } from "./constants";
import type { IProductGroup, TSortKey } from "./types";

const GRID_TRANSITION_MS = 400;

function haveSameCategoryIds(
  first: ReadonlySet<string>,
  second: ReadonlySet<string>,
): boolean {
  if (first.size !== second.size) return false;

  for (const id of first) {
    if (!second.has(id)) return false;
  }
  return true;
}

function toggleCategoryId(categoryIds: Set<string>, id: string) {
  if (categoryIds.has(id)) {
    categoryIds.delete(id);
  } else {
    categoryIds.add(id);
  }
}

class CatalogM {
  selectedCategoryIds = observable.set<string>();
  pendingCategoryIds = observable.set<string>();
  sort: TSortKey = CATALOG_DEFAULT.sort;
  page = CATALOG_DEFAULT.page;
  pageSize = CATALOG_DEFAULT.pageSize;

  isTransitioning = false;
  #transitionTimer: ReturnType<typeof setTimeout> | null = null;

  readonly catalogQuery = new Query({
    queryClient,
    queryKey: CATALOG_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const catalog = await fetchCatalog({ signal });
      cartM.syncCatalogAndNotify(catalog);
      return catalog;
    },
    staleTime: 5 * 60 * 1000,
  });

  constructor() {
    makeAutoObservable(this);
  }

  get categories() {
    return this.catalogQuery.data?.categories ?? [];
  }

  get products() {
    return this.catalogQuery.data?.products ?? [];
  }

  get isReserveCatalog() {
    return this.catalogQuery.data?.source === "reserve";
  }

  private get childrenMap() {
    return buildChildrenMap(this.categories);
  }

  private get groupedCategories() {
    return mergeCategoriesByTitle(this.categories);
  }

  get categoryFilters() {
    return buildCategoryFilters(
      this.categories,
      this.groupedCategories,
      this.childrenMap,
      this.products,
    );
  }

  private get baseProductGroups() {
    return buildProductGroups(this.products);
  }

  get filteredProductGroups(): IProductGroup[] {
    if (this.selectedCategoryIds.size === 0) return this.baseProductGroups;

    const matchingCategoryIds = this.groupedCategories.flatMap(({ ids }) =>
      ids.some((id) => this.selectedCategoryIds.has(id)) ? ids : [],
    );

    const allowedCategoryIds = collectCategoryIdsWithDescendants(
      matchingCategoryIds,
      this.childrenMap,
    );

    return this.baseProductGroups.flatMap((group) => {
      const variants = group.variants.filter(({ categoryId }) =>
        allowedCategoryIds.has(categoryId ?? UNCAT_ID),
      );
      if (variants.length === 0) return [];
      return [{ ...group, variants }];
    });
  }

  get sortedProductGroups(): IProductGroup[] {
    const compare = getComparator(this.sort);
    return this.filteredProductGroups.toSorted((a, b) => {
      const aIsUnavailable = this.isFullyUnavailable(a);
      const bIsUnavailable = this.isFullyUnavailable(b);
      if (aIsUnavailable !== bIsUnavailable) return aIsUnavailable ? 1 : -1;

      return compare(a.variants[0], b.variants[0]);
    });
  }

  private isFullyUnavailable(group: IProductGroup) {
    return group.variants.every(({ available }) => !available);
  }

  get pagedProductGroups(): IProductGroup[] {
    const start = (this.safePage - 1) * this.pageSize;
    return this.sortedProductGroups.slice(start, start + this.pageSize);
  }

  get totalCount() {
    return this.filteredProductGroups.length;
  }

  get totalPages() {
    return Math.max(1, Math.ceil(this.totalCount / this.pageSize));
  }

  get safePage() {
    return Math.min(Math.max(this.page, 1), this.totalPages);
  }

  get showSkeleton() {
    return this.catalogQuery.isLoading || this.isTransitioning;
  }

  get error() {
    return this.catalogQuery.error;
  }

  get isLoading() {
    return this.catalogQuery.isLoading;
  }

  get isEmpty() {
    return (
      this.catalogQuery.isSuccess && !this.showSkeleton && this.totalCount === 0
    );
  }

  get isAnyFilterSelected() {
    return this.selectedCategoryIds.size > 0;
  }

  get skeletonCount() {
    return this.totalCount > 0 ? this.pagedProductGroups.length : this.pageSize;
  }

  get selectedCategoriesQuery(): string {
    return Array.from(this.selectedCategoryIds)
      .sort((a, b) => a.localeCompare(b))
      .join(",");
  }

  private startGridTransition() {
    this.isTransitioning = true;
    if (this.#transitionTimer) clearTimeout(this.#transitionTimer);

    this.#transitionTimer = setTimeout(() => {
      runInAction(() => {
        this.isTransitioning = false;
        this.#transitionTimer = null;
      });
    }, GRID_TRANSITION_MS);
  }

  setSort = (sort: TSortKey) => {
    if (this.sort === sort) return;

    this.startGridTransition();
    this.sort = sort;
    this.page = CATALOG_DEFAULT.page;
  };

  applyRouteFilters = (
    categoryIds: ReadonlySet<string>,
    sort: TSortKey,
    page: number,
  ) => {
    const categoriesChanged = !haveSameCategoryIds(
      categoryIds,
      this.selectedCategoryIds,
    );

    if (!categoriesChanged && this.sort === sort && this.page === page) return;

    this.startGridTransition();
    if (categoriesChanged) this.selectedCategoryIds.replace([...categoryIds]);
    this.sort = sort;
    this.page = page;
  };

  toggleCategory = (id: string) => {
    this.startGridTransition();
    toggleCategoryId(this.selectedCategoryIds, id);
    this.page = CATALOG_DEFAULT.page;
  };

  beginPendingCategorySelection = () => {
    this.pendingCategoryIds.replace(this.selectedCategoryIds);
  };

  togglePendingCategory = (id: string) => {
    toggleCategoryId(this.pendingCategoryIds, id);
  };

  resetPendingCategories = () => {
    this.pendingCategoryIds.clear();
  };

  applyPendingCategories = () => {
    if (
      !haveSameCategoryIds(this.selectedCategoryIds, this.pendingCategoryIds)
    ) {
      this.startGridTransition();
      this.selectedCategoryIds.replace(this.pendingCategoryIds);
      this.page = CATALOG_DEFAULT.page;
    }

    this.resetPendingCategories();
  };

  setPage = (page: number) => {
    this.startGridTransition();
    this.page = page;
  };

  resetFilters = () => {
    this.startGridTransition();
    this.selectedCategoryIds.clear();
    this.sort = CATALOG_DEFAULT.sort;
    this.page = CATALOG_DEFAULT.page;
  };
}

export const catalogM = new CatalogM();
