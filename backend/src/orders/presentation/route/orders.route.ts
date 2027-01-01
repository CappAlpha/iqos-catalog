import { checkAccess, sendAccessError, sendAuthError } from "#src/auth/index";
import { Permission, type createRequirePermission, type TAccessDenial } from "#src/authorization/index";
import { ErrorSchema, handleHttpError, sendHttpError } from "#src/http/index";
import type { OrdersService } from "#src/orders/application/service/orders.service";
import { OrderStorageBusyError } from "#src/orders/application/type/order-storage-error.type";
import type { ICreateOrderRequest } from "#src/orders/domain/util/order-request.util";
import {
    CreateOrderBodySchema,
    OrderConflictSchema,
    OrderHistoryQuerySchema,
    OrderHistoryResponseSchema,
    OrderResponseSchema,
} from "#src/orders/presentation/schema/orders.schema";
import { isSqliteUnavailable } from "#src/shared/database/index";
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from "fastify";

interface IOrdersRouteOptions {
    orders: OrdersService;
    requirePermission: ReturnType<typeof createRequirePermission>;
}

interface IOrderHistoryQuery {
    readonly page?: string;
    readonly limit?: string;
}

const OrderErrors = {
    "checkout-unavailable": {
        status: 503,
        code: "CHECKOUT_UNAVAILABLE",
        message: "Checkout is temporarily unavailable",
    },
    "catalog-changed": { status: 409, code: "CATALOG_CHANGED", message: "The catalog has changed" },
    conflict: {
        status: 409,
        code: "REQUEST_ID_CONFLICT",
        message: "The request ID already belongs to another attempt",
    },
    "item-unavailable": { status: 409, code: "ITEM_UNAVAILABLE", message: "Some order items are unavailable" },
} as const;

function sendOrderError(
    result:
        | { status: Exclude<keyof typeof OrderErrors, "item-unavailable"> }
        | { status: "item-unavailable"; variantIds: readonly string[] },
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const { status, code, message } = OrderErrors[result.status];
    const error = { code, message, traceId: request.id };
    if (result.status === "item-unavailable") {
        return reply.code(status).send({ error: { ...error, details: { variantIds: result.variantIds } } });
    }

    return reply.code(status).send({ error });
}

function sendOrderAccessError(
    status: TAccessDenial["status"] | "auth-required",
    request: FastifyRequest,
    reply: FastifyReply,
) {
    if (status === "permission-denied") return sendAuthError("PERMISSION_DENIED", request, reply);
    return sendAccessError(status, request, reply);
}

export const ordersRoutes: FastifyPluginCallback<IOrdersRouteOptions> = (app, { orders, requirePermission }, done) => {
    const canCreate = requirePermission(Permission.OrdersCreate);
    const canRead = requirePermission(Permission.OrdersReadOwn);

    app.setErrorHandler((error, request, reply) => {
        if (error instanceof OrderStorageBusyError || isSqliteUnavailable(error)) {
            return sendAuthError("DATABASE_UNAVAILABLE", request, reply);
        }
        return handleHttpError(error, request, reply);
    });

    app.addHook("onRequest", (_request, reply, next) => {
        reply.header("Cache-Control", "no-store");
        next();
    });

    app.post<{ Body: ICreateOrderRequest }>("/orders", {
        schema: {
            body: CreateOrderBodySchema,
            querystring: { type: "object", properties: {}, additionalProperties: false },
            response: {
                200: OrderResponseSchema,
                201: OrderResponseSchema,
                409: OrderConflictSchema,
                default: ErrorSchema,
            },
        },
        handler: async (request, reply) => {
            if (!(await canCreate(request, reply))) return reply;

            const result = await checkAccess(request, (token) => orders.create(token, request.body));
            switch (result.status) {
                case "created":
                    return reply.code(201).send(result.order);
                case "replayed":
                    return reply.code(200).send(result.order);
                case "invalid-request":
                    return sendHttpError(400, request, reply);
                case "catalog-unavailable":
                    return sendHttpError(503, request, reply);
                case "checkout-unavailable":
                case "catalog-changed":
                case "conflict":
                case "item-unavailable":
                    return sendOrderError(result, request, reply);
                default:
                    return sendOrderAccessError(result.status, request, reply);
            }
        },
    });

    app.get<{ Querystring: IOrderHistoryQuery }>("/orders", {
        schema: {
            querystring: OrderHistoryQuerySchema,
            response: { 200: OrderHistoryResponseSchema, default: ErrorSchema },
        },
        onRequest: (request, reply, next) => {
            const { "content-length": length, "transfer-encoding": encoding } = request.headers;
            if (Number(length) > 0 || encoding !== undefined) {
                sendHttpError(400, request, reply);
                return;
            }
            next();
        },
        handler: async (request, reply) => {
            if (!(await canRead(request, reply))) return reply;

            const { page = "1", limit = "10" } = request.query;
            const result = await checkAccess(request, (token) => orders.list(token, Number(page), Number(limit)));
            if (result.status === "listed") return result.history;
            if (result.status === "invalid-request") return sendHttpError(400, request, reply);
            return sendOrderAccessError(result.status, request, reply);
        },
    });
    done();
};
