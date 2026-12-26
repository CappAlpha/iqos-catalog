import { CatalogCategoriesModel } from "#src/catalog/domain/model/catalog-categories.model";
import {
    CATALOG_PAGE_SIZE,
    type ICatalogFeed,
    type ICatalogPage,
    type ICatalogPageRequest,
    type IProduct,
    type IProductGroup,
    type TCatalogSort,
    type TCatalogVariant,
} from "#src/catalog/domain/type/catalog.type";

const SizeVariantPattern = /(стик|картридж)/i;
const BlockPattern = /блок/i;
const CleanNamePattern = /,?\s*(пачка|блок.*)/i;
const collator = new Intl.Collator("ru", { sensitivity: "base", numeric: true });

type TComparator = (a: IProduct, b: IProduct) => number;

const compareByName: TComparator = (a, b) => collator.compare(a.name, b.name);
const compareByPrice: TComparator = (a, b) => a.unitPriceMinor - b.unitPriceMinor;

const Comparators: Record<TCatalogSort, TComparator> = {
    nameAsc: compareByName,
    nameDesc: (a, b) => compareByName(b, a),
    priceAsc: (a, b) => compareByPrice(a, b) || compareByName(a, b),
    priceDesc: (a, b) => compareByPrice(b, a) || compareByName(a, b),
};

function parseVariant({ productId, name }: IProduct) {
    if (SizeVariantPattern.test(name)) {
        return {
            type: "size" as const,
            groupId: `size:${productId}`,
            variantLabel: BlockPattern.test(name) ? "Блок" : "Пачка",
            baseName: name.replace(CleanNamePattern, "").trim(),
        };
    }

    const [baseName = name, variantLabel = "Стандарт"] = name.split(/\s*,\s*/);
    return { type: "color" as const, groupId: `color:${baseName}`, variantLabel, baseName };
}

function buildProductGroups(products: readonly IProduct[]): IProductGroup[] {
    const parsedProducts = products.map((product) => ({ product, variant: parseVariant(product) }));
    const groups = Map.groupBy(parsedProducts, ({ variant }) => variant.groupId);

    return [...groups].flatMap(([id, items]) => {
        const [first, ...rest] = items;
        if (!first) return [];

        const { baseName, type } = first.variant;
        const variants: [TCatalogVariant, ...TCatalogVariant[]] = [
            { ...first.product, variantLabel: first.variant.variantLabel },
            ...rest.map(({ product, variant }) => ({ ...product, variantLabel: variant.variantLabel })),
        ];
        if (type === "size") variants.sort(compareByPrice);

        return [{ id, baseName, type, variants }];
    });
}

export class CatalogListingModel {
    private readonly groups: readonly IProductGroup[];
    private readonly categories: CatalogCategoriesModel;

    constructor({ categories, products }: ICatalogFeed) {
        this.groups = buildProductGroups(products);
        this.categories = new CatalogCategoriesModel(categories, products);
    }

    public getPage({
        page,
        sort,
        categoryIds,
    }: ICatalogPageRequest): Pick<ICatalogPage, "groups" | "categoryFilters" | "pagination"> {
        const groups = this.filterGroups(categoryIds);
        const compare = Comparators[sort];
        const ranked = groups.map((group) => ({
            group,
            isUnavailable: group.variants.every(({ available }) => !available),
        }));
        ranked.sort(
            (a, b) =>
                Number(a.isUnavailable) - Number(b.isUnavailable) || compare(a.group.variants[0], b.group.variants[0]),
        );

        const total = ranked.length;
        const totalPages = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));
        const resultPage = Math.min(page, totalPages);
        const start = (resultPage - 1) * CATALOG_PAGE_SIZE;

        return {
            groups: ranked.slice(start, start + CATALOG_PAGE_SIZE).map(({ group }) => group),
            categoryFilters: this.categories.filters,
            pagination: { page: resultPage, total, totalPages },
        };
    }

    private filterGroups(categoryIds: readonly string[]): readonly IProductGroup[] {
        if (categoryIds.length === 0) return this.groups;

        const allowed = this.categories.expandSelection(categoryIds);

        return this.groups.flatMap((group) => {
            const [variant, ...otherVariants] = group.variants.filter(({ categoryId }) => allowed.has(categoryId));
            return variant ? [{ ...group, variants: [variant, ...otherVariants] }] : [];
        });
    }
}
