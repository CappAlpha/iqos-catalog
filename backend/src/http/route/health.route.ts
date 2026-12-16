import type { FastifyPluginCallback } from "fastify";

const ErrorSchema = {
    type: "object",
    additionalProperties: false,
    required: ["error"],
    properties: {
        error: {
            type: "object",
            additionalProperties: false,
            required: ["code", "message", "traceId"],
            properties: {
                code: { type: "string" },
                message: { type: "string" },
                traceId: { type: "string" },
            },
        },
    },
};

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
