import type { IRefreshTokenCodec } from "#src/auth/application/interface/session-tokens.interface";
import { createHash, randomBytes } from "node:crypto";

const REFRESH_BYTES = 32;
const RefreshTokenPattern = /^[A-Za-z0-9_-]{43}$/u;

export const refreshTokenCodec: IRefreshTokenCodec = {
    generate: () => randomBytes(REFRESH_BYTES).toString("base64url"),
    hash: (token) => {
        if (!RefreshTokenPattern.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) {
            return null;
        }

        return createHash("sha256").update(token).digest("hex");
    },
};
