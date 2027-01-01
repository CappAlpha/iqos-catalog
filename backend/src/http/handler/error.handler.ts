import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

const HttpErrors = {
    400: { code: "VALIDATION_ERROR", message: "The request contains invalid data" },
    404: { code: "NOT_FOUND", message: "The requested resource was not found" },
    413: { code: "PAYLOAD_TOO_LARGE", message: "The request body is too large" },
    415: { code: "UNSUPPORTED_MEDIA_TYPE", message: "The request content type is not supported" },
    429: { code: "RATE_LIMITED", message: "Too many requests. Try again later" },
    500: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" },
    503: { code: "CATALOG_UNAVAILABLE", message: "The catalog is temporarily unavailable" },
} as const;

function getErrorStatus(error: unknown): keyof typeof HttpErrors {
    const status = typeof error === "object" && error !== null && "statusCode" in error ? error.statusCode : undefined;
    switch (status) {
        case 400:
        case 404:
        case 413:
        case 415:
        case 429:
            return status;
        default:
            return 500;
    }
}

export function handleHttpError(error: unknown, request: FastifyRequest, reply: FastifyReply) {
    const status = getErrorStatus(error);
    sendHttpError(status, request, reply);
}

export function sendHttpError(status: keyof typeof HttpErrors, request: FastifyRequest, reply: FastifyReply) {
    reply.header("Cache-Control", "no-store");
    return reply.code(status).send({ error: { ...HttpErrors[status], traceId: request.id } });
}

export function registerHttpErrors(app: FastifyInstance) {
    app.setErrorHandler(handleHttpError);
    app.setNotFoundHandler((request, reply) => {
        sendHttpError(404, request, reply);
    });
}
