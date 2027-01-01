const ApiErrorCodes = [
  "ACCESS_EXPIRED",
  "AUTH_REQUIRED",
  "INVALID_ACCESS",
  "SESSION_INVALID",
  "INVALID_CREDENTIALS",
  "REGISTRATION_UNAVAILABLE",
  "VALIDATION_ERROR",
  "RATE_LIMITED",
  "PERMISSION_DENIED",
  "ORIGIN_FORBIDDEN",
  "HTTPS_REQUIRED",
  "DATABASE_UNAVAILABLE",
  "CATALOG_UNAVAILABLE",
  "CHECKOUT_UNAVAILABLE",
  "CATALOG_CHANGED",
  "ITEM_UNAVAILABLE",
  "REQUEST_ID_CONFLICT",
  "PAYLOAD_TOO_LARGE",
] as const;

type TServerCode = (typeof ApiErrorCodes)[number];
type TClientCode =
  | "UNAVAILABLE"
  | "OFFLINE"
  | "NETWORK_UNCERTAIN"
  | "BAD_RESPONSE"
  | "SESSION_CHANGED"
  | "COOKIES_BLOCKED"
  | "STORAGE_ERROR"
  | "LOGOUT_PENDING";

export class ApiError extends Error {
  public readonly code: TServerCode | TClientCode;
  public readonly status: number;
  public readonly variantIds: readonly string[];

  constructor(
    code: TServerCode | TClientCode,
    status = 0,
    variantIds: readonly string[] = [],
  ) {
    super(code);
    this.code = code;
    this.status = status;
    this.variantIds = variantIds;
  }
}

export function apiError(status: number, body: unknown): ApiError {
  const error =
    body && typeof body === "object" && "error" in body && body.error;
  const code =
    error && typeof error === "object" && "code" in error && error.code;
  const knownCode = ApiErrorCodes.find((candidate) => candidate === code);
  const details =
    knownCode === "ITEM_UNAVAILABLE" &&
    error &&
    typeof error === "object" &&
    "details" in error &&
    error.details;
  const ids =
    details &&
    typeof details === "object" &&
    "variantIds" in details &&
    details.variantIds;
  const variantIds = Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string")
    : [];
  return new ApiError(knownCode ?? "BAD_RESPONSE", status, variantIds);
}

export function safeApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError("UNAVAILABLE");
}

export function ensureOnline(): void {
  if (globalThis.navigator?.onLine === false) throw new ApiError("OFFLINE");
}
