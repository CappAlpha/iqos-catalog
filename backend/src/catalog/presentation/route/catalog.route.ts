import type { CatalogService } from "#src/catalog/application/service/catalog.service";
import { CATALOG_LOOKUP_LIMIT, type ICatalogLookup, type TCatalogSort } from "#src/catalog/domain/type/catalog.type";
import {
    CatalogAvailabilitySchema,
    CatalogLookupSchema,
    CatalogPageQuerySchema,
    CatalogPageSchema,
    CatalogRefreshQuerySchema,
} from "#src/catalog/presentation/schema/catalog.schema";
import { ErrorSchema, sendHttpError } from "#src/http/index";
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from "fastify";

interface ICatalogRouteOptions {
    catalog: Pick<CatalogService, "getPage" | "getAvailability">;
}

interface IRefreshQuery {
    refresh?: "1";
}

interface ICatalogQuery extends IRefreshQuery {
    page?: string;
    cat?: string;
    sort?: TCatalogSort;
}

export const catalogRoutes: FastifyPluginCallback<ICatalogRouteOptions> = (app, { catalog }, done) => {
    const limitRefresh = app.createRateLimit({ max: 10, timeWindow: "1 minute" });

    const checkRefreshLimit = async (request: FastifyRequest<{ Querystring: IRefreshQuery }>, reply: FastifyReply) => {
        if (request.query.refresh !== "1") return;

        const limit = await limitRefresh(request);
        if (!limit.isAllowed && limit.isExceeded) {
            reply.header("Retry-After", String(limit.ttlInSeconds));
            return sendHttpError(429, request, reply);
        }
    };

    app.addHook("onRequest", (_request, reply, next) => {
        reply.header("Cache-Control", "no-store");
        next();
    });

    app.get<{ Querystring: ICatalogQuery }>("/catalog", {
        schema: {
            querystring: CatalogPageQuerySchema,
            response: { 200: CatalogPageSchema, default: ErrorSchema },
        },
        preHandler: checkRefreshLimit,
        handler: async (request, reply) => {
            const { page = "1", cat, sort = "nameAsc", refresh } = request.query;
            const pageNumber = Number(page);
            const categoryIds = cat?.split(",").map((id) => id.trim()) ?? [];
            if (!Number.isSafeInteger(pageNumber) || categoryIds.includes(""))
                return sendHttpError(400, request, reply);

            const result = await catalog.getPage({ page: pageNumber, categoryIds, sort }, refresh === "1");
            return result ?? sendHttpError(503, request, reply);
        },
    });

    app.post<{ Body: ICatalogLookup; Querystring: IRefreshQuery }>("/catalog/availability", {
        schema: {
            querystring: CatalogRefreshQuerySchema,
            body: CatalogLookupSchema,
            response: { 200: CatalogAvailabilitySchema, default: ErrorSchema },
        },
        preHandler: checkRefreshLimit,
        handler: async (request, reply) => {
            const { body, query } = request;
            if (body.variantIds.length + body.productIds.length > CATALOG_LOOKUP_LIMIT) {
                return sendHttpError(400, request, reply);
            }

            const result = await catalog.getAvailability(body, query.refresh === "1");
            return result ?? sendHttpError(503, request, reply);
        },
    });
    done();
};
