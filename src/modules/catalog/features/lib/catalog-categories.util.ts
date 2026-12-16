import { FilterGroups, UNCAT_ID } from "../model/constants";
import type {
  IFilterGroup,
  TCategory,
  TMergedCategory,
  TProduct,
} from "../model/types";

export function buildChildrenMap(
  categories: TCategory[],
): Map<string, string[]> {
  const childIdsByParent = new Map<string, string[]>();

  for (const { id, parentId } of categories) {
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

export function mergeCategoriesByTitle(
  categories: TCategory[],
): TMergedCategory[] {
  const groups = Map.groupBy(categories, ({ title }) =>
    title.trim().toLowerCase(),
  );

  return Array.from(groups.values(), (group) => ({
    id: group[0].id,
    title: group[0].title,
    ids: group.map(({ id }) => id),
  }));
}

export function collectCategoryIdsWithDescendants(
  rootIds: string[],
  childrenMap: ReadonlyMap<string, string[]>,
): Set<string> {
  const categoryIds = new Set<string>();

  function collect(id: string) {
    if (categoryIds.has(id)) return;
    categoryIds.add(id);

    for (const childId of childrenMap.get(id) ?? []) {
      collect(childId);
    }
  }

  for (const rootId of rootIds) {
    collect(rootId);
  }

  return categoryIds;
}

export function buildCategoryFilters(
  categories: TCategory[],
  mergedCategories: TMergedCategory[],
  childrenMap: ReadonlyMap<string, string[]>,
  products: TProduct[],
): IFilterGroup[] {
  const mergedIdByCategoryId = new Map<string, string>();
  for (const { id, ids } of mergedCategories) {
    for (const categoryId of ids) {
      mergedIdByCategoryId.set(categoryId, id);
    }
  }

  const populatedCategoryIds = new Set<string>();
  for (const { categoryId } of products) {
    const mergedId = mergedIdByCategoryId.get(categoryId ?? UNCAT_ID);
    if (mergedId) populatedCategoryIds.add(mergedId);
  }
  const populatedCategories = mergedCategories.filter(({ id }) =>
    populatedCategoryIds.has(id),
  );

  return FilterGroups.map(({ key, rootTitle, title }) => {
    const normalizedRootTitle = rootTitle.toLocaleLowerCase();
    const root = categories.find(
      (category) =>
        category.title.trim().toLocaleLowerCase() === normalizedRootTitle,
    );
    if (!root) return { key, title, categories: [] };

    const groupIds = collectCategoryIdsWithDescendants([root.id], childrenMap);
    const filters = populatedCategories
      .filter(({ ids }) => ids.some((id) => groupIds.has(id)))
      .map(({ id, title }) => ({ id, title }));

    return { key, title, categories: filters };
  });
}
