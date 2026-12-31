import { buildApp } from "#src/app";
import { AccessJwtAdapter, refreshTokenCodec } from "#src/auth/index";
import { createAuthEnv } from "#src/config/testing/auth-env.fixture";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { decodeJwt } from "jose";
import type { Knex } from "knex";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PASSWORD = "  Пароль для теста 🌙 7Qz  ";
const WRONG_PASSWORD = "Another credential 2Mb";
const CookieName = "__Host-iqos_refresh";
const AuthPath = "/api/auth";
const NativePath = "/api/auth/native";
const WebOrigin = "https://client.example";
const GeneralOrigin = "https://general.example";
const WebHeaders = { origin: WebOrigin, "x-catalog-csrf": "1" };
const ProxyHttps = { "x-forwarded-proto": "https" };

interface ITokens {
    user: { id: string; username: string };
    accessToken: string;
    tokenType: "Bearer";
    expiresIn: number;
}

interface INativeTokens extends ITokens {
    refreshToken: string;
}

interface IErrorResponse {
    error: { code: string; message: string; traceId: string };
}

function expectError(response: LightMyRequestResponse, status: number, code: string) {
    expect(response.statusCode).toBe(status);
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = response.json<IErrorResponse>();
    const { message, traceId } = body.error;
    expect(message).toEqual(expect.any(String));
    expect(traceId).toMatch(/^[\da-f-]{36}$/u);
    expect(body).toEqual({ error: { code, message, traceId } });
}

function readCookie(response: LightMyRequestResponse) {
    const header = response.headers["set-cookie"];
    expect(header).toEqual(expect.stringContaining("; Path=/; HttpOnly; Secure; SameSite=Strict"));
    if (typeof header !== "string") throw new Error("Expected one refresh cookie");

    return header.split(";", 1)[0] ?? "";
}

function bearer(accessToken: string) {
    return { authorization: `Bearer ${accessToken}` };
}

describe("HTTP API аккаунта", () => {
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;
    let built: Awaited<ReturnType<typeof buildApp>>;
    let app: FastifyInstance;
    let log: string;

    async function startApp(env?: NodeJS.ProcessEnv) {
        const stream = new PassThrough().setEncoding("utf8");
        log = "";
        stream.on("data", (chunk: string) => {
            log += chunk;
        });
        built = await buildApp(
            {
                ...createAuthEnv(),
                NODE_ENV: "test",
                LOG_LEVEL: "info",
                CATALOG_MODE: "local",
                FEED_FILE: "assets/feed/missing-auth-test-fixture.xml",
                SQLITE_PATH: fixture.filename,
                AUTH_WEB_ORIGINS: WebOrigin,
                AUTH_TRUST_LOOPBACK_PROXY: "true",
                CORS_ORIGINS: GeneralOrigin,
                ...env,
            },
            stream,
        );
        ({ app } = built);
    }

    beforeEach(async () => {
        fixture = await createTemporaryDatabase();
        await fixture.database.migrate.latest();
        await startApp();
    });

    afterEach(async () => {
        try {
            await app?.close();
        } finally {
            await fixture?.dispose();
        }
    });

    function post(url: string, payload: NonNullable<InjectOptions["payload"]>, headers?: InjectOptions["headers"]) {
        const usesWebTransport = !url.startsWith(NativePath) && url !== `${AuthPath}/logout-all`;
        return app.inject({
            method: "POST",
            url,
            headers: {
                ...ProxyHttps,
                "content-type": "application/json",
                ...(usesWebTransport ? WebHeaders : {}),
                ...headers,
            },
            payload,
        });
    }

    function me(headers: InjectOptions["headers"]) {
        return app.inject({ url: `${AuthPath}/me`, headers: { ...ProxyHttps, ...headers } });
    }

    it("разрешает preflight с cookie только для доверенного Web-origin", async () => {
        function preflight(path: string, origin: string, method: "POST" | "GET" = "POST") {
            return app.inject({
                method: "OPTIONS",
                url: path,
                headers: {
                    ...ProxyHttps,
                    origin,
                    "access-control-request-method": method,
                    "access-control-request-headers":
                        method === "GET" ? "authorization" : "content-type, x-catalog-csrf",
                },
            });
        }

        for (const action of ["register", "login", "refresh", "logout"]) {
            const path = `${AuthPath}/${action}`;
            const allowed = await preflight(path, WebOrigin);
            expect(allowed.statusCode).toBe(204);
            expect(allowed.headers).toMatchObject({
                "access-control-allow-origin": WebOrigin,
                "access-control-allow-credentials": "true",
                "access-control-allow-methods": "POST",
                "access-control-allow-headers": "Content-Type, X-Catalog-CSRF",
                vary: "Origin",
            });
            expect(allowed.headers["set-cookie"]).toBeUndefined();

            for (const origin of [GeneralOrigin, "https://other.example", "null"]) {
                const denied = await preflight(path, origin);
                expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
                expect(denied.headers["access-control-allow-credentials"]).toBeUndefined();
                expect(denied.headers["set-cookie"]).toBeUndefined();
                expect(denied.headers.vary).toBe("Origin");
            }

            const native = await preflight(`${NativePath}/${action}`, WebOrigin);
            expect(native.statusCode).toBe(404);
            expect(native.headers["access-control-allow-origin"]).toBeUndefined();
            expect(native.headers["access-control-allow-credentials"]).toBeUndefined();
            expect(native.headers["access-control-allow-headers"]).toBeUndefined();
        }

        const shared = await preflight(`${AuthPath}/me`, WebOrigin, "GET");
        expect(shared.statusCode).toBe(204);
        expect(shared.headers["access-control-allow-origin"]).toBe(WebOrigin);
        expect(shared.headers["access-control-allow-headers"]).toBe("Content-Type, Authorization");
        expect(shared.headers["access-control-allow-credentials"]).toBeUndefined();
        expect(await fixture.database("sessions").select("id")).toEqual([]);
    });

    it("до проверки учётных данных отклоняет HTTP и заголовки от непрямого или недоверенного прокси", async () => {
        for (const [remoteAddress, forwardedProtocol] of [
            ["127.0.0.1", "http"],
            ["127.0.0.1", "http, https"],
            ["192.0.2.10", "https"],
        ] as const) {
            const rejected = await app.inject({
                method: "POST",
                url: `${NativePath}/register`,
                remoteAddress,
                headers: { "x-forwarded-proto": forwardedProtocol },
                payload: { username: "Buyer", password: PASSWORD },
            });
            expectError(rejected, 403, "HTTPS_REQUIRED");
            expect(rejected.headers["set-cookie"]).toBeUndefined();
            expect(rejected.headers.location).toBeUndefined();
        }

        expect(await fixture.database("users").select("id")).toEqual([]);
    });

    it("отклоняет Web-запросы без доверенного Origin, заголовка CSRF или JSON", async () => {
        const rejectedHeaders = [
            { "x-catalog-csrf": "1" },
            { ...WebHeaders, origin: "null" },
            { ...WebHeaders, origin: GeneralOrigin },
            { ...WebHeaders, origin: `${WebOrigin}.other.example` },
            { origin: WebOrigin },
            { ...WebHeaders, "x-catalog-csrf": "0" },
        ];
        for (const action of ["register", "login", "refresh", "logout"]) {
            for (const headers of rejectedHeaders) {
                const rejected = await app.inject({
                    method: "POST",
                    url: `${AuthPath}/${action}`,
                    headers: { ...ProxyHttps, ...headers },
                    payload: {},
                });
                expectError(rejected, 403, "ORIGIN_FORBIDDEN");
                expect(rejected.headers["set-cookie"]).toBeUndefined();
            }

            const form = await post(`${AuthPath}/${action}`, "username=buyer", {
                "content-type": "application/x-www-form-urlencoded",
            });
            expectError(form, 415, "UNSUPPORTED_MEDIA_TYPE");
            expect(form.headers["set-cookie"]).toBeUndefined();
        }
        expect(await fixture.database("users").select("id")).toEqual([]);
    });

    it("отклоняет Origin и любой Cookie на нативных маршрутах", async () => {
        for (const action of ["register", "login", "refresh", "logout"]) {
            const path = `${NativePath}/${action}`;
            const payload = { refreshToken: refreshTokenCodec.generate() };
            const browser = await post(path, payload, { origin: WebOrigin });
            expectError(browser, 403, "ORIGIN_FORBIDDEN");
            expect(browser.headers["access-control-allow-origin"]).toBeUndefined();
            expect(browser.headers["set-cookie"]).toBeUndefined();
            expectError(await post(path, payload, { origin: "null" }), 403, "ORIGIN_FORBIDDEN");
            expectError(await post(path, payload, { cookie: "other=value" }), 400, "VALIDATION_ERROR");
        }
    });

    it("отклоняет смешение тела и cookie и сохраняет сессии при попытке обмена в чужом канале", async () => {
        const web = await post(`${AuthPath}/register`, { username: "Buyer", password: PASSWORD });
        const webCookie = readCookie(web);
        const webToken = webCookie.slice(CookieName.length + 1);
        const native = await post(`${NativePath}/login`, { username: "Buyer", password: PASSWORD });
        const { refreshToken: nativeToken } = native.json<INativeTokens>();
        const nativeCookie = `${CookieName}=${nativeToken}`;

        const mixedWeb = await post(`${AuthPath}/refresh`, { refreshToken: nativeToken }, { cookie: webCookie });
        const mixedNative = await post(`${NativePath}/refresh`, { refreshToken: nativeToken }, { cookie: webCookie });
        const duplicate = await post(`${AuthPath}/refresh`, {}, { cookie: `${webCookie}; ${webCookie}` });
        for (const rejected of [mixedWeb, mixedNative, duplicate]) {
            expectError(rejected, 400, "VALIDATION_ERROR");
            expect(rejected.headers["set-cookie"]).toBeUndefined();
        }
        const asNative = await post(`${NativePath}/refresh`, { refreshToken: webToken });
        const asWeb = await post(`${AuthPath}/refresh`, {}, { cookie: nativeCookie });
        expectError(asNative, 401, "SESSION_INVALID");
        expectError(asWeb, 401, "SESSION_INVALID");
        expect(asNative.headers["set-cookie"]).toBeUndefined();
        expect(asWeb.headers["set-cookie"]).toBeUndefined();

        expect((await post(`${NativePath}/logout`, { refreshToken: webToken })).statusCode).toBe(204);
        expect((await post(`${AuthPath}/logout`, {}, { cookie: nativeCookie })).statusCode).toBe(204);
        expect(await fixture.database("refresh_tokens").pluck("used_at")).toEqual([null, null]);
        expect((await post(`${AuthPath}/refresh`, {}, { cookie: webCookie })).statusCode).toBe(200);
        expect((await post(`${NativePath}/refresh`, { refreshToken: nativeToken })).statusCode).toBe(200);
    });

    it("выдаёт и удаляет Secure cookie в явно настроенном режиме SameSite=None", async () => {
        await app.close();
        await startApp({
            AUTH_WEB_COOKIE_SAME_SITE: "None",
            AUTH_ABSOLUTE_TTL_SECONDS: "1200",
            AUTH_IDLE_TTL_SECONDS: "900",
            AUTH_ACCESS_TTL_SECONDS: "60",
        });

        const registered = await post(`${AuthPath}/register`, { username: "Buyer", password: PASSWORD });
        const header = registered.headers["set-cookie"];
        expect(registered.statusCode).toBe(201);
        if (typeof header !== "string") throw new Error("Expected one refresh cookie");
        const [cookie, age, ...attributes] = header.split("; ");
        expect(cookie).toMatch(/^__Host-iqos_refresh=[\w-]+$/u);
        expect(Number(age?.replace("Max-Age=", ""))).toBeGreaterThan(0);
        expect(Number(age?.replace("Max-Age=", ""))).toBeLessThanOrEqual(900);
        expect(attributes).toEqual(["Path=/", "HttpOnly", "Secure", "SameSite=None"]);

        const logout = await post(`${AuthPath}/logout`, {}, { cookie });
        expect(logout.statusCode).toBe(204);
        expect(logout.headers["set-cookie"]).toBe(`${CookieName}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None`);
    });

    it("регистрирует аккаунт и сохраняет сессию Web, выдаёт профиль и ротирует cookie", async () => {
        const registered = await post(`${AuthPath}/register`, { username: " MiX.ed_7 ", password: PASSWORD });
        expect(registered.statusCode).toBe(201);
        expect(registered.headers["cache-control"]).toBe("no-store");
        expect(app.server.listening).toBe(false);
        const first = registered.json<ITokens>();
        const firstCookie = readCookie(registered);

        const profile = await me(bearer(first.accessToken));
        const refreshed = await post(`${AuthPath}/refresh`, {}, { cookie: firstCookie });
        const next = refreshed.json<ITokens>();
        const claims = decodeJwt(first.accessToken);

        expect(first).toEqual({
            user: { id: claims.sub, username: "MiX.ed_7" },
            accessToken: first.accessToken,
            tokenType: "Bearer",
            expiresIn: first.expiresIn,
        });
        expect(first.expiresIn).toBeLessThanOrEqual(built.config.auth.accessTtlSeconds);
        expect(first.expiresIn).toBeGreaterThan(0);
        expect(profile.statusCode).toBe(200);
        expect(profile.headers["cache-control"]).toBe("no-store");
        expect(profile.json()).toEqual({ user: first.user });
        expect(refreshed.statusCode).toBe(200);
        expect(refreshed.headers["cache-control"]).toBe("no-store");
        expect(next).toEqual({ ...first, accessToken: next.accessToken, expiresIn: next.expiresIn });
        expect(next.expiresIn).toBeGreaterThan(0);
        expect(decodeJwt(next.accessToken)).toMatchObject({ sid: claims.sid, sub: claims.sub });
        expect(Object.keys(claims).sort()).toEqual(["aud", "exp", "iat", "iss", "jti", "sid", "sub"]);
        expect(readCookie(refreshed)).not.toBe(firstCookie);
        expect(await fixture.database("refresh_tokens").pluck("token_hash")).toHaveLength(2);
        expect(
            await fixture.database("user_roles").join("roles", "roles.id", "user_roles.role_id").pluck("code"),
        ).toEqual(["user"]);
    });

    it("создаёт отдельный вход при недоступном XML и отзывает все устройства только владельца", async () => {
        const native = await post(`${NativePath}/register`, { username: "Buyer", password: PASSWORD });
        const first = native.json<INativeTokens>();
        const catalog = await app.inject("/api/catalog");
        const web = await post(`${AuthPath}/login`, { username: " bUYER ", password: PASSWORD });
        const second = web.json<ITokens>();
        const other = await post(`${NativePath}/register`, { username: "Another", password: PASSWORD });
        const otherTokens = other.json<INativeTokens>();
        const rotated = await post(`${NativePath}/refresh`, { refreshToken: first.refreshToken });
        const newNative = rotated.json<INativeTokens>();

        expect(catalog.statusCode).toBe(503);
        expect(native.statusCode).toBe(201);
        expect(native.headers["set-cookie"]).toBeUndefined();
        expect(first).toEqual({
            user: { id: decodeJwt(first.accessToken).sub, username: "Buyer" },
            accessToken: first.accessToken,
            refreshToken: first.refreshToken,
            tokenType: "Bearer",
            expiresIn: first.expiresIn,
        });
        expect(first.expiresIn).toBeGreaterThan(0);
        expect(web.statusCode).toBe(200);
        expect(second.user).toEqual(first.user);
        expect(decodeJwt(second.accessToken).sid).not.toBe(decodeJwt(first.accessToken).sid);
        expect(rotated.statusCode).toBe(200);
        expect(rotated.headers["set-cookie"]).toBeUndefined();
        expect(newNative.refreshToken).not.toBe(first.refreshToken);

        const logout = await post(`${AuthPath}/logout-all`, {}, bearer(second.accessToken));

        expect(logout.statusCode).toBe(204);
        expect(logout.body).toBe("");
        expect(logout.headers["cache-control"]).toBe("no-store");
        for (const token of [first.accessToken, second.accessToken, newNative.accessToken]) {
            expectError(await me(bearer(token)), 401, "SESSION_INVALID");
        }
        expectError(
            await post(`${NativePath}/refresh`, { refreshToken: newNative.refreshToken }),
            401,
            "SESSION_INVALID",
        );
        const otherMe = await me(bearer(otherTokens.accessToken));
        expect(otherMe.statusCode).toBe(200);
        expect(otherMe.json()).toEqual({ user: otherTokens.user });
    });

    it("возвращает одинаковый отказ при неверном пароле и неизвестном логине", async () => {
        await post(`${AuthPath}/register`, { username: "Buyer", password: PASSWORD });

        const wrong = await post(`${AuthPath}/login`, { username: "Buyer", password: WRONG_PASSWORD });
        const absent = await post(`${AuthPath}/login`, { username: "Unknown", password: WRONG_PASSWORD });

        expectError(wrong, 401, "INVALID_CREDENTIALS");
        expectError(absent, 401, "INVALID_CREDENTIALS");
        const { date: wrongDate, ...wrongHeaders } = wrong.headers;
        const { date: absentDate, ...absentHeaders } = absent.headers;
        expect(wrongDate).toBeDefined();
        expect(absentDate).toBeDefined();
        expect(wrongHeaders).toEqual(absentHeaders);
        const { traceId } = wrong.json<IErrorResponse>().error;
        expect(wrong.json()).toEqual({ error: { ...absent.json<IErrorResponse>().error, traceId } });
    });

    it("после возможной потери ответа отклоняет повтор регистрации и принимает обычный вход", async () => {
        const { statusCode } = await post(`${AuthPath}/register`, { username: " Buyer ", password: PASSWORD });

        const duplicate = await post(`${NativePath}/register`, { username: "bUYER", password: PASSWORD });
        const login = await post(`${NativePath}/login`, { username: "buyer", password: PASSWORD });

        expect(statusCode).toBe(201);
        expectError(duplicate, 409, "REGISTRATION_UNAVAILABLE");
        expect(duplicate.headers["set-cookie"]).toBeUndefined();
        expect(login.statusCode).toBe(200);
        expect(await fixture.database("users").pluck("username_key")).toEqual(["buyer"]);
        expect(
            await fixture.database("user_roles").join("roles", "roles.id", "user_roles.role_id").pluck("code"),
        ).toEqual(["user"]);
        expect(await fixture.database("sessions").pluck("id")).toHaveLength(2);
    });

    it("откатывает аккаунт и сессию при сбое записи первого refresh-токена", async () => {
        const { database } = fixture;
        await database.raw(`CREATE TRIGGER fail_first_refresh BEFORE INSERT ON refresh_tokens
            BEGIN SELECT RAISE(ABORT, 'fixture private database message'); END`);

        const failed = await post(`${AuthPath}/register`, { username: "Buyer", password: PASSWORD });

        expectError(failed, 500, "INTERNAL_ERROR");
        expect(failed.headers["set-cookie"]).toBeUndefined();
        expect(await database("users").select("id")).toEqual([]);
        expect(await database("user_roles").select()).toEqual([]);
        expect(await database("sessions").select("id")).toEqual([]);
        expect(await database("refresh_tokens").select("id")).toEqual([]);
        expect(log).not.toContain("fixture private database message");

        await database.raw("DROP TRIGGER fail_first_refresh");
        const retried = await post(`${AuthPath}/register`, { username: "Buyer", password: PASSWORD });
        expect(retried.statusCode).toBe(201);
    });

    it("откатывает регистрацию, если базовой роли нет", async () => {
        const { database } = fixture;
        const userRole = database("roles").where({ code: "user" }).select("id");
        await database("role_permissions").whereIn("role_id", userRole).delete();
        await database("roles").where({ code: "user" }).delete();

        const response = await post(`${NativePath}/register`, { username: "Buyer", password: PASSWORD });

        expectError(response, 500, "INTERNAL_ERROR");
        expect(await database("users").select("id")).toEqual([]);
        expect(await database("user_roles").select()).toEqual([]);
        expect(await database("sessions").select("id")).toEqual([]);
        expect(await database("refresh_tokens").select("id")).toEqual([]);
    });

    it("отклоняет поля прав при регистрации и входе в обоих каналах", async () => {
        const credentials = { username: "Buyer", password: PASSWORD };
        const fields = [{ role: "admin" }, { roles: ["admin"] }, { permissions: ["roles.assign"] }, { isAdmin: true }];

        for (const [index, fieldsToSend] of fields.entries()) {
            for (const prefix of [AuthPath, NativePath]) {
                for (const action of ["register", "login"]) {
                    const response = await post(
                        `${prefix}/${action}`,
                        { ...credentials, ...fieldsToSend },
                        { "x-forwarded-for": `192.0.2.${index + 1}` },
                    );
                    expectError(response, 400, "VALIDATION_ERROR");
                }
            }
        }
        expect(await fixture.database("users").select("id")).toEqual([]);
    });

    it("соблюдает лимит по нормализованному отсутствующему логину независимо от адреса и канала", async () => {
        for (let count = 0; count <= 5; count++) {
            const response = await app.inject({
                method: "POST",
                url: count % 2 ? `${NativePath}/login` : `${AuthPath}/login`,
                headers: {
                    ...ProxyHttps,
                    ...(count % 2 ? {} : WebHeaders),
                    "x-forwarded-for": `192.0.2.${count + 1}`,
                },
                payload: { username: count % 2 ? " MissING " : "missing", password: WRONG_PASSWORD },
            });

            if (count < 5) expectError(response, 401, "INVALID_CREDENTIALS");
            else {
                expectError(response, 429, "RATE_LIMITED");
                expect(response.headers["retry-after"]).toEqual(expect.stringMatching(/^[1-9]\d*$/u));
            }
        }
    });

    it("ограничивает регистрацию по адресу клиента за прокси и учитывает refresh отдельно", async () => {
        for (let count = 0; count <= 5; count++) {
            const response = await post(
                `${AuthPath}/register`,
                { username: `buyer${count}`, password: "short" },
                { "x-forwarded-for": `192.0.2.${count + 1}, 192.0.2.100` },
            );

            if (count < 5) expectError(response, 400, "VALIDATION_ERROR");
            else {
                expectError(response, 429, "RATE_LIMITED");
                expect(response.headers["retry-after"]).toBeDefined();
            }
        }

        const unknown = refreshTokenCodec.generate();
        for (let count = 0; count <= 30; count++) {
            const refresh = await post(`${NativePath}/refresh`, { refreshToken: unknown });

            if (count < 30) expectError(refresh, 401, "SESSION_INVALID");
            else {
                expectError(refresh, 429, "RATE_LIMITED");
                expect(refresh.headers["retry-after"]).toBeDefined();
            }
        }
    });

    it("отклоняет чужие поля, параметры, неправильные типы, формат и размер тела", async () => {
        const extraRole = { username: "Buyer", password: PASSWORD, role: "admin" };
        const invalidRequests = [
            [`${AuthPath}/register`, extraRole],
            [`${NativePath}/register`, extraRole],
            [`${AuthPath}/login`, { username: 123, password: PASSWORD }],
            [`${NativePath}/login`, "null"],
            [`${NativePath}/refresh`, "{"],
            [`${NativePath}/logout`, {}],
            [`${NativePath}/refresh`, { refreshToken: "a".repeat(43) }],
            [`${AuthPath}/refresh`, { refreshToken: refreshTokenCodec.generate() }],
            [`${AuthPath}/logout?token=private-query`, {}],
            [`${AuthPath}/logout-all`, { userId: "another-user" }],
        ] as const;

        for (const [url, payload] of invalidRequests) {
            expectError(await post(url, payload), 400, "VALIDATION_ERROR");
        }
        const media = await post(`${AuthPath}/login`, "username=buyer", { "content-type": "text/plain" });
        const tooLarge = await post(`${AuthPath}/login`, { username: "buyer", password: "x".repeat(8_192) });

        expectError(media, 415, "UNSUPPORTED_MEDIA_TYPE");
        expectError(tooLarge, 413, "PAYLOAD_TOO_LARGE");
        expect(await fixture.database("users").select("id")).toEqual([]);
    });

    it("выходит по refresh при истёкшем Bearer и одинаково отвечает при повторном выходе", async () => {
        const registered = await post(`${AuthPath}/register`, { username: "Buyer", password: PASSWORD });
        const { accessToken, user } = registered.json<ITokens>();
        const cookie = readCookie(registered);
        const { sid } = decodeJwt(accessToken);
        if (typeof sid !== "string") throw new Error("Expected a sid claim");
        const expiresAt = Math.floor(Date.now() / 1_000) - 1;
        const expired = await new AccessJwtAdapter(built.config.auth).sign({
            sessionId: sid,
            userId: user.id,
            issuedAt: expiresAt - 30,
            expiresAt,
        });

        const meExpired = await me(bearer(expired));
        const meMissing = await me({ cookie });
        const meInvalid = await me(bearer("invalid"));
        const logout = await post(`${AuthPath}/logout`, {}, { cookie, ...bearer(expired) });
        const repeat = await post(`${AuthPath}/logout`, {}, { cookie });
        const noCookie = await post(`${AuthPath}/logout`, {});
        const unknown = await post(`${NativePath}/logout`, { refreshToken: refreshTokenCodec.generate() });
        const meRevoked = await me(bearer(accessToken));

        expectError(meExpired, 401, "ACCESS_EXPIRED");
        expect(meExpired.headers["www-authenticate"]).toBe("Bearer");
        expectError(meMissing, 401, "AUTH_REQUIRED");
        expectError(meInvalid, 401, "INVALID_ACCESS");
        expectError(meRevoked, 401, "SESSION_INVALID");
        expect(unknown.statusCode).toBe(204);
        expect(unknown.headers["set-cookie"]).toBeUndefined();
        for (const result of [logout, repeat, noCookie]) {
            expect(result.statusCode).toBe(204);
            expect(result.headers["cache-control"]).toBe("no-store");
            expect(result.headers["set-cookie"]).toEqual(expect.stringContaining(`${CookieName}=; Max-Age=0;`));
            expect(result.body).toBe("");
        }
    });

    it("в DELETE сохраняет исходный refresh после занятого COMMIT и принимает его повторно", async () => {
        const { database } = fixture;
        expect(await database.raw("PRAGMA journal_mode = DELETE")).toEqual([{ journal_mode: "delete" }]);
        const registered = await post(`${NativePath}/register`, { username: "Buyer", password: PASSWORD });
        expect(registered.statusCode).toBe(201);
        const { refreshToken } = registered.json<INativeTokens>();

        await database.transaction(async (reader) => {
            expect(await reader("refresh_tokens").pluck("used_at")).toEqual([null]);

            const failed = await post(`${NativePath}/refresh`, { refreshToken });

            expectError(failed, 503, "DATABASE_UNAVAILABLE");
            expect(await reader("refresh_tokens").pluck("used_at")).toEqual([null]);
        });
        expect(await database("refresh_tokens").pluck("used_at")).toEqual([null]);

        const next = await post(`${NativePath}/refresh`, { refreshToken });

        expect(next.statusCode).toBe(200);
        expect(next.json<INativeTokens>().refreshToken).not.toBe(refreshToken);
        expect(await database("refresh_tokens").orderBy("used_at", "desc").pluck("used_at")).toEqual([
            expect.any(String),
            null,
        ]);
    });

    it.each([
        { stage: "COMMIT", isRollbackFailed: false },
        { stage: "COMMIT и ROLLBACK", isRollbackFailed: true },
    ])("в WAL после отказа $stage сохраняет поколение и позволяет выйти", async ({ isRollbackFailed }) => {
        const { database } = fixture;
        expect(await database.raw("PRAGMA journal_mode = WAL")).toEqual([{ journal_mode: "wal" }]);
        const registered = await post(`${NativePath}/register`, { username: "Buyer", password: PASSWORD });
        expect(registered.statusCode).toBe(201);
        const { accessToken, refreshToken } = registered.json<INativeTokens>();
        await database.raw(`CREATE TABLE refresh_constraint_fixture (
                refresh_id TEXT NOT NULL REFERENCES refresh_tokens(id) DEFERRABLE INITIALLY DEFERRED
            )`);
        await database.raw(`CREATE TRIGGER reject_refresh_at_commit AFTER INSERT ON refresh_tokens
                BEGIN INSERT INTO refresh_constraint_fixture (refresh_id) VALUES ('missing'); END`);
        const failedStatements: string[] = [];
        if (isRollbackFailed) {
            const client = built.database.client as Knex.Client;
            const connection = (await client.acquireConnection()) as { exec(source: string): void };
            try {
                vi.spyOn(connection, "exec").mockImplementationOnce((statement) => {
                    failedStatements.push(statement);
                    throw new Error("Fixture rollback failure");
                });
            } finally {
                await client.releaseConnection(connection);
            }
        }

        const failed = await post(`${NativePath}/refresh`, { refreshToken });

        expectError(failed, 500, "INTERNAL_ERROR");
        if (isRollbackFailed) expect(failedStatements).toEqual(["ROLLBACK"]);
        expect(await database("refresh_tokens").pluck("used_at")).toEqual([null]);
        expect(await database("refresh_constraint_fixture").select("refresh_id")).toEqual([]);
        await database.raw("DROP TRIGGER reject_refresh_at_commit");

        const logout = await post(`${NativePath}/logout`, { refreshToken });

        expect(logout.statusCode).toBe(204);
        expectError(await me(bearer(accessToken)), 401, "SESSION_INVALID");
    });

    it("после потери ответа на refresh отзывает сессию при повторе старого значения", async () => {
        const registered = await post(`${NativePath}/register`, { username: "Buyer", password: PASSWORD });
        const first = registered.json<INativeTokens>();
        const rotated = await post(`${NativePath}/refresh`, { refreshToken: first.refreshToken });
        const next = rotated.json<INativeTokens>();

        const repeated = await post(`${NativePath}/refresh`, { refreshToken: first.refreshToken });
        const current = await post(`${NativePath}/refresh`, { refreshToken: next.refreshToken });
        const profile = await me(bearer(next.accessToken));

        expect(rotated.statusCode).toBe(200);
        expectError(repeated, 401, "SESSION_INVALID");
        expectError(current, 401, "SESSION_INVALID");
        expectError(profile, 401, "SESSION_INVALID");
    });

    it("отклоняет истёкший refresh и не помечает поколение использованным", async () => {
        const registered = await post(`${NativePath}/register`, { username: "Buyer", password: PASSWORD });
        const { refreshToken } = registered.json<INativeTokens>();
        await fixture.database("refresh_tokens").update({
            issued_at: new Date(Date.now() - 3_000).toISOString(),
            expires_at: new Date(Date.now() - 1_000).toISOString(),
        });

        const expired = await post(`${NativePath}/refresh`, { refreshToken });

        expectError(expired, 401, "SESSION_INVALID");
        expect(await fixture.database("refresh_tokens").pluck("used_at")).toEqual([null]);
    });

    it("возвращает 503 без очистки cookie, если база занята и отзыв не записан", async () => {
        const registered = await post(`${AuthPath}/register`, { username: "Buyer", password: PASSWORD });
        const cookie = readCookie(registered);
        const { accessToken } = registered.json<ITokens>();
        const writer = await fixture.database.transaction();
        await writer.raw("UPDATE sessions SET id = id WHERE 0");

        try {
            const logout = await post(`${AuthPath}/logout`, {}, { cookie });
            expectError(logout, 503, "DATABASE_UNAVAILABLE");
            expect(logout.headers["set-cookie"]).toBeUndefined();
        } finally {
            await writer.rollback();
        }

        const profile = await me(bearer(accessToken));
        expect(profile.statusCode).toBe(200);
    });

    it("пишет в журнал traceId и шаблон маршрута без секретов, тела и идентификатора сессии", async () => {
        const registered = await post(`${NativePath}/register`, { username: "Buyer", password: PASSWORD });
        const { accessToken, refreshToken } = registered.json<INativeTokens>();
        const user = await fixture.database("users").first<{ password_hash: string }>("password_hash");
        const { sid } = decodeJwt(accessToken);
        if (!user || typeof sid !== "string") throw new Error("Expected stored credentials and a sid claim");

        const invalid = await post(
            `${AuthPath}/login?token=${refreshToken}`,
            {
                username: "Buyer",
                password: WRONG_PASSWORD,
            },
            bearer(accessToken),
        );
        const { error } = invalid.json<IErrorResponse>();

        expectError(invalid, 400, "VALIDATION_ERROR");
        expect(log).toContain(error.traceId);
        expect(log).toContain(`"route":"${AuthPath}/login"`);
        for (const secret of [PASSWORD, WRONG_PASSWORD, accessToken, refreshToken, user.password_hash, sid]) {
            expect(log).not.toContain(secret);
            expect(invalid.body).not.toContain(secret);
        }
    });
});
