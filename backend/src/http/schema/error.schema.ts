export const ErrorSchema = {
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
