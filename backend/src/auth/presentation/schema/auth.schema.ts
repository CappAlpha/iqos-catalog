import { REFRESH_TOKEN_LENGTH, RefreshTokenPattern } from "#src/auth/domain/util/refresh-token.util";
import { ErrorSchema } from "#src/http/index";

export const AuthEmptyObjectSchema = { type: "object", properties: {}, additionalProperties: false };

export const AuthCredentialsSchema = {
    type: "object",
    additionalProperties: false,
    required: ["username", "password"],
    properties: {
        username: { type: "string" },
        password: { type: "string" },
    },
};

const RefreshTokenSchema = {
    type: "string",
    minLength: REFRESH_TOKEN_LENGTH,
    maxLength: REFRESH_TOKEN_LENGTH,
    pattern: RefreshTokenPattern.source,
};

export const NativeRefreshBodySchema = {
    type: "object",
    additionalProperties: false,
    required: ["refreshToken"],
    properties: { refreshToken: RefreshTokenSchema },
};

const UserSchema = {
    type: "object",
    additionalProperties: false,
    required: ["id", "username"],
    properties: { id: { type: "string" }, username: { type: "string" } },
};

export const MeResponseSchema = {
    type: "object",
    additionalProperties: false,
    required: ["user"],
    properties: { user: UserSchema },
};

export const WebTokenResponseSchema = {
    type: "object",
    additionalProperties: false,
    required: ["user", "accessToken", "tokenType", "expiresIn"],
    properties: {
        user: UserSchema,
        accessToken: { type: "string" },
        tokenType: { type: "string", const: "Bearer" },
        expiresIn: { type: "integer", minimum: 0 },
    },
};

export const NativeTokenResponseSchema = {
    ...WebTokenResponseSchema,
    required: [...WebTokenResponseSchema.required, "refreshToken"],
    properties: { ...WebTokenResponseSchema.properties, refreshToken: RefreshTokenSchema },
};

export const AuthErrorResponses = {
    400: ErrorSchema,
    401: ErrorSchema,
    403: ErrorSchema,
    409: ErrorSchema,
    413: ErrorSchema,
    415: ErrorSchema,
    429: ErrorSchema,
    500: ErrorSchema,
    503: ErrorSchema,
};
