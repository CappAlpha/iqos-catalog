const NullableText = { type: ["string", "null"] };

const CategorySchema = {
    type: "object",
    additionalProperties: false,
    required: ["id", "title", "parentId"],
    properties: {
        id: { type: "string", minLength: 1 },
        title: { type: "string", minLength: 1 },
        parentId: NullableText,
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
        variantId: { type: "string", pattern: "^v1_[0-9a-f]{64}$" },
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

export const CatalogResponseSchema = {
    type: "object",
    additionalProperties: false,
    required: ["categories", "products", "source", "canCheckout", "catalogVersion", "fetchedAt"],
    properties: {
        categories: { type: "array", items: CategorySchema },
        products: { type: "array", minItems: 1, items: ProductSchema },
        source: { type: "string", enum: ["local", "primary", "reserve"] },
        canCheckout: { type: "boolean" },
        catalogVersion: { type: "string", pattern: "^c1_[0-9a-f]{64}$" },
        fetchedAt: { type: "integer", minimum: 0 },
    },
};

export const CatalogQuerySchema = {
    type: "object",
    additionalProperties: false,
    properties: { refresh: { type: "string", const: "1" } },
};
