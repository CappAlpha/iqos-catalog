import { makeAutoObservable, observable, runInAction } from "mobx";
import { Query } from "mobx-tanstack-query";
import { queryClient } from "mobx-tanstack-query/preset";

import { cartM } from "@/modules/cart/features/model/cartM";

import { fetchCatalog } from "../api/fetchCatalog";
import { getComparator } from "../lib/comparators";
import {
  CATALOG_DEFAULT,
  CATALOG_QUERY_KEY,
  UNCAT_ID,
  GROUP_KEYWORDS,
  GROUP_TITLES,
  BLOCK_REGEX,
  CLEAN_NAME_REGEX,
  SIZE_VARIANT_REGEX,
} from "./constants";
import type {
  IFilterGroup,
  TFilterGroupKey,
  TMergedCategory,
  TProduct,
  IProductGroup,
  TSortKey,
} from "./types";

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

  get childrenMap(): Map<string, string[]> {
    const childIdsByParent = new Map<string, string[]>();

    for (const { id, parentId } of this.categories) {
      if (!parentId) continue;

      const childIds = childIdsByParent.get(parentId);
      if (childIds) {
        childIds.push(id);
      } else {
        childIdsByParent.set(parentId, [id]);
      }
    }

    return childIdsByParent;
  }

  get groupedCategories(): TMergedCategory[] {
    const groups = Map.groupBy(this.categories, (cat) =>
      cat.title.trim().toLowerCase(),
    );

    return Array.from(groups.values(), (cats) => ({
      ...cats[0],
      ids: cats.map((c) => c.id),
    }));
  }

  get groupIdsMap(): Map<TFilterGroupKey, Set<string>> {
    const categoryIdsByGroup = new Map<TFilterGroupKey, Set<string>>();

    for (const key of Object.keys(GROUP_KEYWORDS) as TFilterGroupKey[]) {
      const keyword = GROUP_KEYWORDS[key].trim().toLocaleLowerCase();
      const root = this.categories.find(
        ({ title }) => title.trim().toLocaleLowerCase() === keyword,
      );

      const categoryIds = root
        ? this.collectCategoryIdsWithDescendants([root.id])
        : new Set<string>();
      categoryIdsByGroup.set(key, categoryIds);
    }

    return categoryIdsByGroup;
  }

  get categoryFilters(): IFilterGroup[] {
    const groupedCategories = this.groupedCategories;
    const mergedIdByCategoryId = new Map<string, string>();
    for (const { id: mergedId, ids } of groupedCategories) {
      for (const categoryId of ids) {
        mergedIdByCategoryId.set(categoryId, mergedId);
      }
    }

    const productCountByMergedId = new Map<string, number>();
    for (const { categoryId } of this.products) {
      const mergedId = mergedIdByCategoryId.get(categoryId ?? UNCAT_ID);
      if (!mergedId) continue;

      const count = productCountByMergedId.get(mergedId) ?? 0;
      productCountByMergedId.set(mergedId, count + 1);
    }

    const groupKeys = Object.keys(GROUP_KEYWORDS) as TFilterGroupKey[];

    return groupKeys.map((key) => {
      const groupIds = this.groupIdsMap.get(key) ?? new Set();

      const categories = groupedCategories.flatMap(({ id, title, ids }) => {
        const count = productCountByMergedId.get(id) ?? 0;
        if (
          count === 0 ||
          !ids.some((categoryId) => groupIds.has(categoryId))
        ) {
          return [];
        }
        return [{ id, title, count }];
      });

      return {
        key,
        title: GROUP_TITLES[key],
        categories,
      };
    });
  }

  get baseProductGroups(): IProductGroup[] {
    const parsedProducts = this.products.map((product) => ({
      ...product,
      meta: this.parseProductData(product),
    }));

    const groups = Map.groupBy(parsedProducts, (item) => item.meta.groupId);

    return Array.from(groups.values(), (items) => {
      const { baseName, type } = items[0].meta;

      const sortedItems =
        type === "size"
          ? items.toSorted((a, b) => (a.price ?? 0) - (b.price ?? 0))
          : items;

      const variants = sortedItems.map(({ meta, ...product }, i) => ({
        ...product,
        variantLabel: meta.variantLabel,
        originalId: product.id,
        id: `${product.id}_${i}`,
      }));

      return {
        id: items[0].id,
        baseName,
        type,
        variants,
      };
    });
  }

  get filteredProductGroups(): IProductGroup[] {
    if (this.selectedCategoryIds.size === 0) return this.baseProductGroups;

    const matchingCategoryIds = this.groupedCategories.flatMap(({ ids }) =>
      ids.some((id) => this.selectedCategoryIds.has(id)) ? ids : [],
    );

    const allowedCategoryIds =
      this.collectCategoryIdsWithDescendants(matchingCategoryIds);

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

  private collectCategoryIdsWithDescendants(rootIds: string[]): Set<string> {
    const categoryIds = new Set<string>();

    const collect = (id: string) => {
      if (categoryIds.has(id)) return;
      categoryIds.add(id);

      const children = this.childrenMap.get(id);
      if (children) {
        for (const childId of children) {
          collect(childId);
        }
      }
    };

    for (const rootId of rootIds) {
      collect(rootId);
    }
    return categoryIds;
  }

  private parseProductData({ id, name }: TProduct) {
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
    this.pendingCategoryIds.clear();
    this.selectedCategoryIds.forEach((id) => this.pendingCategoryIds.add(id));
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
      this.selectedCategoryIds.clear();
      for (const id of this.pendingCategoryIds) {
        this.selectedCategoryIds.add(id);
      }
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
