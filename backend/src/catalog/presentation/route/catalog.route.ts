import type { CatalogService } from "#src/catalog/application/service/catalog.service";
import { CatalogQuerySchema, CatalogResponseSchema } from "#src/catalog/presentation/schema/catalog.schema";
import { ErrorSchema, sendHttpError } from "#src/http/index";
import type { FastifyPluginCallback } from "fastify";

interface ICatalogRouteOptions {
    catalog: Pick<CatalogService, "getCatalog">;
}

export const catalogRoutes: FastifyPluginCallback<ICatalogRouteOptions> = (app, { catalog }, done) => {
    const limitRefresh = app.createRateLimit({ max: 10, timeWindow: "1 minute" });

    app.get<{ Querystring: { refresh?: "1" } }>("/catalog", {
        schema: {
            querystring: CatalogQuerySchema,
            response: { 200: CatalogResponseSchema, default: ErrorSchema },
        },
        onRequest: (_request, reply, next) => {
            reply.header("Cache-Control", "no-store");
            next();
        },
        handler: async (request, reply) => {
            const shouldRefresh = request.query.refresh === "1";
            if (shouldRefresh) {
                const limit = await limitRefresh(request);
                if (!limit.isAllowed && limit.isExceeded) {
                    reply.header("Retry-After", String(limit.ttlInSeconds));
                    return sendHttpError(429, request, reply);
                }
            }

            const snapshot = await catalog.getCatalog(shouldRefresh);
            if (!snapshot) return sendHttpError(503, request, reply);

            return snapshot.response;
        },
    });
    done();
};
