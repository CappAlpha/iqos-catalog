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
    const map = new Map<string, string[]>();

    for (const { id, parentId } of this.categories) {
      if (!parentId) continue;

      if (!map.has(parentId)) {
        map.set(parentId, []);
      }
      map.get(parentId)!.push(id);
    }

    return map;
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
    const map = new Map<TFilterGroupKey, Set<string>>();

    for (const key of Object.keys(GROUP_KEYWORDS) as TFilterGroupKey[]) {
      const root = this.categories.find(
        ({ title }) =>
          GROUP_KEYWORDS[key].trim().toLocaleLowerCase() ===
          title.trim().toLocaleLowerCase(),
      );

      const childIds = root
        ? this.getAllChildIds([root.id])
        : new Set<string>();
      map.set(key, childIds);
    }

    return map;
  }

  get categoryFilters(): IFilterGroup[] {
    const childToParentId = new Map<string, string>();
    for (const { id: parentId, ids } of this.groupedCategories) {
      for (const childId of ids) {
        childToParentId.set(childId, parentId);
      }
    }

    const counts = new Map<string, number>();
    for (const { categoryId } of this.products) {
      const parentId = childToParentId.get(categoryId ?? UNCAT_ID);
      if (parentId) {
        counts.set(parentId, (counts.get(parentId) ?? 0) + 1);
      }
    }

    const groupKeys = Object.keys(GROUP_KEYWORDS) as TFilterGroupKey[];

    return groupKeys.map((key) => {
      const groupIds = this.groupIdsMap.get(key) ?? new Set();

      const categoriesInGroup = this.groupedCategories.flatMap(
        ({ id, title, ids }) => {
          const count = counts.get(id) ?? 0;
          const isInGroup = ids.some((childId) => groupIds.has(childId));

          if (isInGroup && count > 0) {
            return [{ id, title, count }];
          }
          return [];
        },
      );

      return {
        key,
        title: GROUP_TITLES[key],
        categories: categoriesInGroup,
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

    const expandedIds = this.groupedCategories.flatMap((group) =>
      group.ids.some((id) => this.selectedCategoryIds.has(id)) ? group.ids : [],
    );

    const allowedIds = this.getAllChildIds(expandedIds);

    return this.baseProductGroups
      .map((group) => ({
        ...group,
        variants: group.variants.filter((v) =>
          allowedIds.has(v.categoryId ?? UNCAT_ID),
        ),
      }))
      .filter((group) => group.variants.length > 0);
  }

  get sortedProductGroups(): IProductGroup[] {
    const compare = getComparator(this.sort);
    return this.filteredProductGroups.toSorted(
      (a, b) =>
        (this.isFullyUnavailable(a) ? 1 : 0) -
          (this.isFullyUnavailable(b) ? 1 : 0) ||
        compare(a.variants[0], b.variants[0]),
    );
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

  private getAllChildIds(rootIds: string[]): Set<string> {
    const result = new Set<string>();

    const collect = (id: string) => {
      if (result.has(id)) return;
      result.add(id);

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
    return result;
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

  private triggerTransition(ms = 400) {
    this.isTransitioning = true;
    if (this.#transitionTimer) clearTimeout(this.#transitionTimer);

    this.#transitionTimer = setTimeout(() => {
      runInAction(() => {
        this.isTransitioning = false;
        this.#transitionTimer = null;
      });
    }, ms);
  }

  private updateWithTransition(updateFn: () => void) {
    this.triggerTransition();
    updateFn();
  }

  setSort = (key: TSortKey) => {
    if (this.sort === key) return;
    this.updateWithTransition(() => {
      this.sort = key;
      this.page = CATALOG_DEFAULT.page;
    });
  };

  applyRouteFilters = (
    categoryIds: ReadonlySet<string>,
    sort: TSortKey,
    page: number,
  ) => {
    const nextCategoryIds = [...categoryIds];
    const categoriesChanged =
      this.selectedCategoryIds.size !== categoryIds.size ||
      nextCategoryIds.some((id) => !this.selectedCategoryIds.has(id));

    if (!categoriesChanged && this.sort === sort && this.page === page) return;

    this.updateWithTransition(() => {
      if (categoriesChanged) this.selectedCategoryIds.replace(nextCategoryIds);
      this.sort = sort;
      this.page = page;
    });
  };

  toggleCategory = (id: string) => {
    this.updateWithTransition(() => {
      if (this.selectedCategoryIds.has(id)) {
        this.selectedCategoryIds.delete(id);
      } else {
        this.selectedCategoryIds.add(id);
      }
      this.page = CATALOG_DEFAULT.page;
    });
  };

  beginPendingCategorySelection = () => {
    this.pendingCategoryIds.clear();
    this.selectedCategoryIds.forEach((id) => this.pendingCategoryIds.add(id));
  };

  togglePendingCategory = (id: string) => {
    if (this.pendingCategoryIds.has(id)) {
      this.pendingCategoryIds.delete(id);
    } else {
      this.pendingCategoryIds.add(id);
    }
  };

  resetPendingCategories = () => {
    this.pendingCategoryIds.clear();
  };

  applyPendingCategories = () => {
    const hasChanged =
      this.selectedCategoryIds.size !== this.pendingCategoryIds.size ||
      Array.from(this.selectedCategoryIds).some(
        (id) => !this.pendingCategoryIds.has(id),
      );

    if (hasChanged) {
      this.updateWithTransition(() => {
        this.selectedCategoryIds.clear();
        this.pendingCategoryIds.forEach((id) =>
          this.selectedCategoryIds.add(id),
        );
        this.page = CATALOG_DEFAULT.page;
      });
    }

    this.resetPendingCategories();
  };

  setPage = (n: number) => {
    this.triggerTransition();
    this.page = n;
  };

  resetFilters = () => {
    this.updateWithTransition(() => {
      this.selectedCategoryIds.clear();
      this.sort = CATALOG_DEFAULT.sort;
      this.page = CATALOG_DEFAULT.page;
    });
  };
}

export const catalogM = new CatalogM();
