import { ErrorSchema } from "#src/http/schema/error.schema";
import type { FastifyPluginCallback } from "fastify";

export const healthRoutes: FastifyPluginCallback = (app, _options, done) => {
    app.get("/health", {
        schema: {
            querystring: { type: "object", additionalProperties: false },
            response: {
                200: {
                    type: "object",
                    additionalProperties: false,
                    required: ["status"],
                    properties: { status: { type: "string", const: "ok" } },
                },
                default: ErrorSchema,
            },
        },
        handler: () => ({ status: "ok" }),
    });
    done();
};
