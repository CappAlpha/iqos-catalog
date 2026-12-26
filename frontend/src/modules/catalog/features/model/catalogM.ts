import { makeAutoObservable, observable, runInAction } from "mobx";

import { createCatalogQuery } from "./catalog-query";
import { CATALOG_DEFAULT } from "./constants";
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
  isTransitioning = false;
  #transitionTimer: ReturnType<typeof setTimeout> | null = null;

  readonly #listing: ReturnType<typeof createCatalogQuery>;

  constructor() {
    makeAutoObservable(this);

    this.#listing = createCatalogQuery(() => ({
      page: this.page,
      sort: this.sort,
      categories: this.selectedCategoriesQuery,
    }));
  }

  get catalogQuery() {
    return this.#listing.query;
  }

  refreshCatalog = () => this.#listing.refresh();

  get isReserveCatalog() {
    return this.catalogQuery.data?.source === "reserve";
  }

  get isLocalCatalog() {
    return this.catalogQuery.data?.source === "local";
  }

  get categoryFilters() {
    return this.catalogQuery.data?.categoryFilters ?? [];
  }

  get pagedProductGroups(): IProductGroup[] {
    return this.catalogQuery.isPlaceholderData
      ? []
      : (this.catalogQuery.data?.groups ?? []);
  }

  get totalPages() {
    return (
      this.catalogQuery.data?.pagination.totalPages ?? CATALOG_DEFAULT.page
    );
  }

  get safePage() {
    if (this.catalogQuery.isPlaceholderData)
      return Math.min(this.page, this.totalPages);
    return this.catalogQuery.data?.pagination.page ?? CATALOG_DEFAULT.page;
  }

  get showSkeleton() {
    return (
      this.isLoading ||
      this.catalogQuery.isPlaceholderData ||
      this.isTransitioning
    );
  }

  get error() {
    return this.catalogQuery.error;
  }

  get isLoading() {
    return this.catalogQuery.isLoading;
  }

  get isEmpty() {
    return !this.showSkeleton && this.catalogQuery.data?.pagination.total === 0;
  }

  get isAnyFilterSelected() {
    return this.selectedCategoryIds.size > 0;
  }

  get skeletonCount() {
    return this.pagedProductGroups.length || CATALOG_DEFAULT.pageSize;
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
    if (this.page === page) return;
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
