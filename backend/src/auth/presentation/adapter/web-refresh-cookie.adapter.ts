import { REFRESH_TOKEN_LENGTH, RefreshTokenPattern } from "#src/auth/domain/util/refresh-token.util";
import type { FastifyReply } from "fastify";

const COOKIE_NAME = "__Host-iqos_refresh";
const COOKIE_ATTRIBUTES = "Path=/; HttpOnly; Secure; SameSite=Strict";

export function readWebRefreshCookie(header: string | undefined): string | null | undefined {
    let token: string | undefined;
    for (const cookie of header?.split(";") ?? []) {
        const [name, ...parts] = cookie.trim().split("=");
        if (name?.trimEnd() !== COOKIE_NAME) continue;

        const [value] = parts;
        if (
            token !== undefined ||
            parts.length !== 1 ||
            value?.length !== REFRESH_TOKEN_LENGTH ||
            !RefreshTokenPattern.test(value)
        ) {
            return null;
        }
        token = value;
    }

    return token;
}

export function setWebRefreshCookie(reply: FastifyReply, token: string, maxAge: number) {
    reply.header("Set-Cookie", `${COOKIE_NAME}=${token}; Max-Age=${maxAge}; ${COOKIE_ATTRIBUTES}`);
}
