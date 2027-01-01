import { MAX_ACCESS_TOKEN_LENGTH } from "#src/auth/application/interface/session-tokens.interface";
import { AccessJwtAdapter } from "#src/auth/infrastructure/adapter/access-jwt.adapter";
import { CompactSign, decodeJwt, decodeProtectedHeader, SignJWT } from "jose";
import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

const NOW = Date.UTC(2026, 11, 16, 10, 0, 0, 750);
const NOW_SECONDS = Math.floor(NOW / 1_000);
const ActiveKey = randomBytes(64);
const PreviousKey = randomBytes(32);
const Config = {
    issuer: "catalog-test",
    audience: "catalog-test-api",
    accessTtlSeconds: 900,
    activeKid: "current",
    signingKeys: new Map([
        ["current", ActiveKey],
        ["previous", PreviousKey],
    ]),
};
const Identity = { userId: randomUUID(), sessionId: randomUUID() };
const Claims = {
    sub: Identity.userId,
    sid: Identity.sessionId,
    jti: randomUUID(),
    iss: Config.issuer,
    aud: Config.audience,
    iat: NOW_SECONDS,
    exp: NOW_SECONDS + Config.accessTtlSeconds,
};
const Header = { alg: "HS256", typ: "catalog-access+jwt", kid: Config.activeKid };

describe("Access JWT", () => {
    it("выдаёт JWT только с обязательными полями, активным ключом и новым jti", async () => {
        const codec = new AccessJwtAdapter(Config);
        const input = { ...Identity, issuedAt: Claims.iat, expiresAt: Claims.exp };

        const first = await codec.sign(input);
        const second = await codec.sign(input);

        expect(decodeProtectedHeader(first)).toEqual(Header);
        const claims = decodeJwt(first);
        expect(claims).toEqual({ ...Claims, jti: claims.jti });
        expect(claims.jti).toMatch(/^[0-9a-f-]{36}$/u);
        expect(claims.jti).not.toEqual(decodeJwt(second).jti);
        await expect(codec.verify(first, NOW)).resolves.toEqual({
            status: "valid",
            identity: Identity,
            expiresAt: Claims.exp,
        });
    });

    it.each([
        ["другой издатель", { iss: "another-stand" }],
        ["другое назначение", { aud: "another-api" }],
        ["список назначений", { aud: [Config.audience, "another-api"] }],
        ["неверный sub", { sub: "wrong" }],
        ["неверный sid", { sid: null }],
        ["неверный jti", { jti: "wrong" }],
        ["пропущенный exp", { exp: undefined }],
        ["пропущенный iat", { iat: undefined }],
        ["строковый iat", { iat: "not-a-number" }],
        ["будущий iat", { iat: NOW_SECONDS + 1 }],
        ["дробный iat", { iat: NOW_SECONDS - 0.5 }],
        ["дробный exp", { exp: NOW_SECONDS + 3.5 }],
        ["будущий nbf", { nbf: NOW_SECONDS + 1 }],
        ["дробный nbf", { nbf: NOW_SECONDS - 0.5 }],
        ["истёкший токен с неверным nbf", { iat: NOW_SECONDS - 2, exp: NOW_SECONDS - 1, nbf: NOW_SECONDS }],
        ["нулевой срок", { exp: NOW_SECONDS }],
        ["чрезмерный срок", { exp: Claims.exp + 1 }],
        ["истёкший токен с чрезмерным сроком", { iat: NOW_SECONDS - 902, exp: NOW_SECONDS - 1 }],
    ])("отклоняет JWT с некорректными полями (%s)", async (_case, override) => {
        const codec = new AccessJwtAdapter(Config);

        const payload = Buffer.from(JSON.stringify({ ...Claims, ...override }));
        const token = await new CompactSign(payload).setProtectedHeader(Header).sign(ActiveKey);

        await expect(codec.verify(token, NOW)).resolves.toEqual({ status: "invalid-access" });
    });

    it("отклоняет неверную подпись, чужой тип, неизвестный ключ, другие алгоритмы и слишком длинный JWT", async () => {
        const codec = new AccessJwtAdapter(Config);
        const signed = (header = Header, key = ActiveKey) => new SignJWT(Claims).setProtectedHeader(header).sign(key);
        const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
        const tokens = [
            await signed(Header, PreviousKey),
            await signed({ ...Header, typ: "refresh+jwt" }),
            await signed({ ...Header, kid: "unknown" }),
            await signed({ ...Header, alg: "HS512" }),
            `${encode({ ...Header, alg: "none" })}.${encode(Claims)}.`,
            await new SignJWT({ ...Claims, extra: "x".repeat(MAX_ACCESS_TOKEN_LENGTH) })
                .setProtectedHeader(Header)
                .sign(ActiveKey),
        ];

        for (const token of tokens) {
            await expect(codec.verify(token, NOW)).resolves.toEqual({ status: "invalid-access" });
        }
    });

    it("принимает nbf на текущей секунде и отклоняет JWT с первой миллисекунды exp", async () => {
        const codec = new AccessJwtAdapter(Config);
        const token = await new SignJWT({ ...Claims, nbf: NOW_SECONDS }).setProtectedHeader(Header).sign(ActiveKey);

        await expect(codec.verify(token, Claims.exp * 1_000 - 1)).resolves.toMatchObject({ status: "valid" });
        await expect(codec.verify(token, Claims.exp * 1_000)).resolves.toEqual({ status: "access-expired" });
        await expect(codec.verify(token, Claims.exp * 1_000 + 1)).resolves.toEqual({ status: "access-expired" });
    });

    it("проверяет JWT прежним ключом до его удаления и подписывает только активным", async () => {
        const old = new AccessJwtAdapter({ ...Config, activeKid: "previous" });
        const current = new AccessJwtAdapter(Config);
        const retired = new AccessJwtAdapter({ ...Config, signingKeys: new Map([["current", ActiveKey]]) });
        const input = { ...Identity, issuedAt: Claims.iat, expiresAt: Claims.exp };

        const oldToken = await old.sign(input);
        const newToken = await current.sign(input);

        expect(decodeProtectedHeader(oldToken).kid).toBe("previous");
        expect(decodeProtectedHeader(newToken).kid).toBe("current");
        await expect(current.verify(oldToken, NOW)).resolves.toMatchObject({ status: "valid" });
        await expect(retired.verify(oldToken, NOW)).resolves.toEqual({ status: "invalid-access" });
        await expect(retired.verify(newToken, NOW)).resolves.toMatchObject({ status: "valid" });
    });
});
