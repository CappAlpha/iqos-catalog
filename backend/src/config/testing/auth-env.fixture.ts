import { randomBytes } from "node:crypto";

export function createAuthEnv() {
    const kid = "test-key";
    return {
        AUTH_ISSUER: "catalog-test",
        AUTH_AUDIENCE: "catalog-test-api",
        AUTH_ACTIVE_KID: kid,
        AUTH_SIGNING_KEYS: JSON.stringify([{ kid, key: randomBytes(32).toString("base64url") }]),
    };
}
