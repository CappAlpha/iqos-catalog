import {
    CatalogFilterKeys,
    type ICatalogFilter,
    type ICategory,
    type IProduct,
} from "#src/catalog/domain/type/catalog.type";

const FilterGroups = {
    devices: { rootTitle: "устройства", title: "Устройства" },
    sticks: { rootTitle: "стики", title: "Тип стиков" },
    accessories: { rootTitle: "аксессуары и комплектующие", title: "Аксессуары и комплектующие" },
} as const;

export class CatalogCategoriesModel {
    private readonly categoriesByTitle: ReadonlyMap<string, readonly ICategory[]>;
    private readonly childIdsByParent = new Map<string, string[]>();
    public readonly filters: readonly ICatalogFilter[];

    constructor(categories: readonly ICategory[], products: readonly IProduct[]) {
        this.categoriesByTitle = Map.groupBy(categories, ({ title }) => title.trim().toLowerCase());

        for (const { id, parentId } of categories) {
            if (!parentId) continue;

            const childIds = this.childIdsByParent.get(parentId);
            if (childIds) childIds.push(id);
            else this.childIdsByParent.set(parentId, [id]);
        }

        const productCategoryIds = new Set(products.map(({ categoryId }) => categoryId));
        const populated = [...this.categoriesByTitle.values()].filter((group) =>
            group.some(({ id }) => productCategoryIds.has(id)),
        );

        this.filters = CatalogFilterKeys.map((key) => {
            const { rootTitle, title } = FilterGroups[key];
            const roots = this.categoriesByTitle.get(rootTitle) ?? [];
            const descendants = this.collectDescendants(roots.map(({ id }) => id));
            const filters = populated.flatMap((group) => {
                const [category] = group;
                if (!category || !group.some(({ id }) => descendants.has(id))) return [];

                return [{ id: category.id, title: category.title }];
            });

            return { key, title, categories: filters };
        });
    }

    public expandSelection(categoryIds: readonly string[]): ReadonlySet<string> {
        const selected = new Set(categoryIds);
        const roots = [...this.categoriesByTitle.values()].flatMap((group) =>
            group.some(({ id }) => selected.has(id)) ? group.map(({ id }) => id) : [],
        );

        return this.collectDescendants(roots);
    }

    private collectDescendants(rootIds: readonly string[]): ReadonlySet<string> {
        const ids = new Set(rootIds);
        for (const id of ids) {
            for (const childId of this.childIdsByParent.get(id) ?? []) ids.add(childId);
        }
        return ids;
    }
}
