import { ErrorSchema } from "#src/http/index";
import { MAX_ORDER_PAGE_SIZE, OrderRequestIdPattern } from "#src/orders/domain/util/order-request.util";
import { MAX_ORDER_ITEMS, MAX_ORDER_ITEM_QUANTITY } from "#src/orders/domain/util/order-total.util";

const VariantIdSchema = { type: "string", minLength: 1 };
const QuantitySchema = { type: "integer", minimum: 1, maximum: MAX_ORDER_ITEM_QUANTITY };
const MoneySchema = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };

export const CreateOrderBodySchema = {
    type: "object",
    additionalProperties: false,
    required: ["requestId", "catalogVersion", "items"],
    properties: {
        requestId: { type: "string", minLength: 36, maxLength: 36, pattern: OrderRequestIdPattern.source },
        catalogVersion: { type: "string", minLength: 1 },
        items: {
            type: "array",
            minItems: 1,
            maxItems: MAX_ORDER_ITEMS,
            items: {
                type: "object",
                additionalProperties: false,
                required: ["variantId", "quantity"],
                properties: { variantId: VariantIdSchema, quantity: QuantitySchema },
            },
        },
    },
};

const QueryIntegerSchema = { type: "string", pattern: "^[0-9]+$" };

export const OrderHistoryQuerySchema = {
    type: "object",
    additionalProperties: false,
    properties: { page: QueryIntegerSchema, limit: QueryIntegerSchema },
};

export const OrderResponseSchema = {
    type: "object",
    additionalProperties: false,
    required: ["id", "date", "currencyId", "totalPriceMinor", "items"],
    properties: {
        id: { type: "string" },
        date: { type: "string", format: "date-time" },
        currencyId: { type: "string", const: "RUB" },
        totalPriceMinor: MoneySchema,
        items: {
            type: "array",
            items: {
                type: "object",
                additionalProperties: false,
                required: ["productId", "variantId", "name", "pictureUrl", "unitPriceMinor", "quantity"],
                properties: {
                    productId: { type: "string" },
                    variantId: VariantIdSchema,
                    name: { type: "string" },
                    pictureUrl: { type: ["string", "null"] },
                    unitPriceMinor: MoneySchema,
                    quantity: QuantitySchema,
                },
            },
        },
    },
};

export const OrderHistoryResponseSchema = {
    type: "object",
    additionalProperties: false,
    required: ["items", "pagination"],
    properties: {
        items: { type: "array", items: OrderResponseSchema },
        pagination: {
            type: "object",
            additionalProperties: false,
            required: ["page", "limit", "total", "totalPages"],
            properties: {
                page: { type: "integer", minimum: 1 },
                limit: { type: "integer", minimum: 1, maximum: MAX_ORDER_PAGE_SIZE },
                total: { type: "integer", minimum: 0 },
                totalPages: { type: "integer", minimum: 0 },
            },
        },
    },
};

export const OrderConflictSchema = {
    ...ErrorSchema,
    properties: {
        error: {
            ...ErrorSchema.properties.error,
            properties: {
                ...ErrorSchema.properties.error.properties,
                details: {
                    type: "object",
                    additionalProperties: false,
                    required: ["variantIds"],
                    properties: { variantIds: { type: "array", items: VariantIdSchema } },
                },
            },
        },
    },
};
