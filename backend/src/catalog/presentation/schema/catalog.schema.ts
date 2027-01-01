import {
    CATALOG_LOOKUP_LIMIT,
    CATALOG_PAGE_SIZE,
    CatalogFilterKeys,
    CatalogSortKeys,
} from "#src/catalog/domain/type/catalog.type";

const NullableText = { type: ["string", "null"] };

const VariantIdPattern = "^v1_[0-9a-f]{64}$";
const PositiveInteger = { type: "integer", minimum: 1 };

const CategorySchema = {
    type: "object",
    additionalProperties: false,
    required: ["id", "title"],
    properties: {
        id: { type: "string", minLength: 1 },
        title: { type: "string", minLength: 1 },
    },
};

const ProductSchema = {
    type: "object",
    additionalProperties: false,
    required: [
        "productId",
        "variantId",
        "name",
        "description",
        "unitPriceMinor",
        "currencyId",
        "available",
        "categoryId",
        "categoryTitle",
        "pictureUrl",
        "url",
    ],
    properties: {
        productId: { type: "string", minLength: 1 },
        variantId: { type: "string", pattern: VariantIdPattern },
        name: { type: "string", minLength: 1 },
        description: NullableText,
        unitPriceMinor: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        currencyId: { type: "string", const: "RUB" },
        available: { type: "boolean" },
        categoryId: { type: "string", minLength: 1 },
        categoryTitle: NullableText,
        pictureUrl: NullableText,
        url: NullableText,
    },
};

const ProductGroupSchema = {
    type: "object",
    additionalProperties: false,
    required: ["id", "baseName", "type", "variants"],
    properties: {
        id: { type: "string", minLength: 1 },
        baseName: { type: "string" },
        type: { type: "string", enum: ["size", "color"] },
        variants: {
            type: "array",
            minItems: 1,
            items: {
                ...ProductSchema,
                required: [...ProductSchema.required, "variantLabel"],
                properties: { ...ProductSchema.properties, variantLabel: { type: "string" } },
            },
        },
    },
};

const CategoryFilterSchema = {
    type: "object",
    additionalProperties: false,
    required: ["key", "title", "categories"],
    properties: {
        key: { type: "string", enum: CatalogFilterKeys },
        title: { type: "string", minLength: 1 },
        categories: { type: "array", items: CategorySchema },
    },
};

const CatalogMetadata = {
    source: { type: "string", enum: ["local", "primary", "reserve"] },
    canCheckout: { type: "boolean" },
    catalogVersion: { type: "string", pattern: "^c1_[0-9a-f]{64}$" },
    fetchedAt: { type: "integer", minimum: 0 },
};

export const CatalogPageSchema = {
    type: "object",
    additionalProperties: false,
    required: [...Object.keys(CatalogMetadata), "groups", "categoryFilters", "pagination"],
    properties: {
        ...CatalogMetadata,
        groups: { type: "array", maxItems: CATALOG_PAGE_SIZE, items: ProductGroupSchema },
        categoryFilters: { type: "array", items: CategoryFilterSchema },
        pagination: {
            type: "object",
            additionalProperties: false,
            required: ["page", "total", "totalPages"],
            properties: { page: PositiveInteger, total: { type: "integer", minimum: 0 }, totalPages: PositiveInteger },
        },
    },
};

export const CatalogRefreshQuerySchema = {
    type: "object",
    additionalProperties: false,
    properties: { refresh: { type: "string", const: "1" } },
};

export const CatalogPageQuerySchema = {
    ...CatalogRefreshQuerySchema,
    properties: {
        ...CatalogRefreshQuerySchema.properties,
        page: { type: "string", pattern: "^[1-9][0-9]{0,15}$" },
        cat: { type: "string", minLength: 1, maxLength: 4096 },
        sort: { type: "string", enum: CatalogSortKeys },
    },
};

export const CatalogLookupSchema = {
    type: "object",
    additionalProperties: false,
    required: ["variantIds", "productIds"],
    properties: {
        variantIds: {
            type: "array",
            maxItems: CATALOG_LOOKUP_LIMIT,
            items: { type: "string", pattern: VariantIdPattern },
        },
        productIds: { type: "array", maxItems: CATALOG_LOOKUP_LIMIT, items: { type: "string", minLength: 1 } },
    },
};

export const CatalogAvailabilitySchema = {
    type: "object",
    additionalProperties: false,
    required: [...Object.keys(CatalogMetadata), "products"],
    properties: { ...CatalogMetadata, products: { type: "array", items: ProductSchema } },
};
