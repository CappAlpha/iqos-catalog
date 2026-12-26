import type { IRefreshTokenCodec } from "#src/auth/application/interface/session-tokens.interface";
import { REFRESH_TOKEN_LENGTH, RefreshTokenPattern } from "#src/auth/domain/util/refresh-token.util";
import { createHash, randomBytes } from "node:crypto";

const REFRESH_BYTES = 32;

export const refreshTokenCodec: IRefreshTokenCodec = {
    generate: () => randomBytes(REFRESH_BYTES).toString("base64url"),
    hash: (token) => {
        if (token.length !== REFRESH_TOKEN_LENGTH || !RefreshTokenPattern.test(token)) return null;

        return createHash("sha256").update(token).digest("hex");
    },
};
