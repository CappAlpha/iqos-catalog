// A 32-byte value ends in a base64url character whose two padding bits are zero.
export const RefreshTokenPattern = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u;
export const REFRESH_TOKEN_LENGTH = 43;
