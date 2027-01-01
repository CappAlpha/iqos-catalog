import { buildApp } from "#src/app";
import { AuthorizationService, bootstrapAdmin, Permission, RoleManagementService } from "#src/authorization/index";
import { SqliteAuthorizationRepository } from "#src/authorization/infrastructure/index";
import { createAuthEnv } from "#src/config/testing/auth-env.fixture";
import { createDatabase } from "#src/shared/database/index";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { SqliteUserRepository } from "#src/users/infrastructure/index";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const TestPermissions = {
    create: Permission.OrdersCreate,
    history: Permission.OrdersReadOwn,
    admin: Permission.RolesAssign,
    unknown: "orders.read.all",
};

describe("Проверка прав и изменение ролей", () => {
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;
    let built: Awaited<ReturnType<typeof buildApp>>;
    let repository: SqliteAuthorizationRepository;
    const now = Date.now;
    const newId = randomUUID;

    beforeEach(async () => {
        fixture = await createTemporaryDatabase();
        await fixture.database.migrate.latest();
        await fixture.database.raw("PRAGMA journal_mode = WAL");
        repository = new SqliteAuthorizationRepository(fixture.database);
        built = await buildApp({
            ...createAuthEnv(),
            CATALOG_MODE: "local",
            LOG_LEVEL: "silent",
            SQLITE_PATH: fixture.filename,
            AUTH_TRUST_LOOPBACK_PROXY: "true",
            AUTH_WEB_ORIGINS: "https://client.example",
        });
        for (const [action, permission] of Object.entries(TestPermissions)) {
            const check = built.requirePermission(permission);
            built.app.get(`/test/${action}`, async (request, reply) => {
                const identity = await check(request, reply);
                return identity ? { userId: identity.userId } : reply;
            });
        }
    });

    afterEach(async () => {
        try {
            await built?.app.close();
        } finally {
            await fixture?.dispose();
        }
    });

    async function createAccount(username: string, hasDefaultRole = true) {
        const id = randomUUID();
        const timestamp = new Date().toISOString();
        await new SqliteUserRepository(fixture.database).create({
            id,
            username,
            usernameKey: username,
            passwordHash: "fixture",
            createdAt: timestamp,
            updatedAt: timestamp,
        });
        if (hasDefaultRole) await repository.assignDefaultRole(id);
        return id;
    }

    async function bootstrap(userId: string) {
        return bootstrapAdmin(userId, { repository, now, newId });
    }

    function audit() {
        return fixture.database("role_audit").select().orderBy("rowid");
    }

    function roleCodes(userId: string) {
        return fixture
            .database("user_roles")
            .join("roles", "roles.id", "user_roles.role_id")
            .where({ user_id: userId })
            .orderBy("code")
            .pluck<string[]>("code");
    }

    function request(action: keyof typeof TestPermissions, token?: string) {
        return built.app.inject({
            url: `/test/${action}`,
            headers: token ? { authorization: `Bearer ${token}` } : {},
        });
    }

    it("проверяет текущие разрешения гостя, пользователя, администратора и аккаунта без роли", async () => {
        const buyerId = await createAccount("buyer");
        const adminId = await createAccount("admin");
        const noRoleId = await createAccount("no-role", false);
        await expect(bootstrap(adminId)).resolves.toEqual({ status: "changed" });
        const buyer = await built.sessions.create(buyerId, "web");
        const admin = await built.sessions.create(adminId, "web");
        const noRole = await built.sessions.create(noRoleId, "native");
        const authorization = new AuthorizationService(repository);

        const guest = await request("create");
        expect(guest.statusCode).toBe(401);
        expect(guest.json()).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
        for (const session of [buyer, admin]) {
            for (const action of ["create", "history"] as const) {
                const response = await request(action, session.accessToken);
                expect(response.statusCode).toBe(200);
                expect(response.json()).toEqual({ userId: session.userId });
                expect(response.headers["cache-control"]).toBe("no-store");
            }
        }
        expect((await request("admin", admin.accessToken)).statusCode).toBe(200);
        for (const [action, token] of [
            ["admin", buyer.accessToken],
            ["create", noRole.accessToken],
            ["history", noRole.accessToken],
            ["admin", noRole.accessToken],
            ["unknown", admin.accessToken],
        ] as const) {
            const response = await request(action, token);
            expect(response.statusCode).toBe(403);
            expect(response.json()).toMatchObject({ error: { code: "PERMISSION_DENIED" } });
            expect(response.headers["cache-control"]).toBe("no-store");
        }
        await expect(authorization.hasPermission(adminId, "*")).resolves.toBe(false);
        await expect(authorization.hasPermission(buyerId, Permission.OrdersReadOwn)).resolves.toBe(true);

        await fixture.database("user_roles").where({ user_id: buyerId }).delete();
        expect((await request("history", buyer.accessToken)).statusCode).toBe(403);
        const logout = await built.app.inject({
            method: "POST",
            url: "/api/auth/logout-all",
            headers: {
                authorization: `Bearer ${buyer.accessToken}`,
                "x-forwarded-proto": "https",
                "content-type": "application/json",
            },
            payload: {},
        });
        expect(logout.statusCode).toBe(204);
    });

    it("возвращает 503 при ошибке чтения прав и 401 при отсутствии Bearer", async () => {
        const userId = await createAccount("buyer");
        const { accessToken } = await built.sessions.create(userId, "web");
        await fixture.database.schema.dropTable("role_permissions");

        const response = await request("create", accessToken);
        const guest = await request("create");

        expect(response.statusCode).toBe(503);
        expect(response.json()).toMatchObject({ error: { code: "DATABASE_UNAVAILABLE" } });
        expect(response.body).not.toContain(accessToken);
        expect(guest.statusCode).toBe(401);
    });

    it("аудирует отказы с подтверждённым инициатором и сохраняет действующие сессии", async () => {
        const buyerId = await createAccount("buyer");
        const adminId = await createAccount("admin");
        const absentId = randomUUID();
        await bootstrap(adminId);
        const buyer = await built.sessions.create(buyerId, "web");
        const admin = await built.sessions.create(adminId, "native");
        const { roleManagement } = built;

        for (const [result, reason] of [
            [roleManagement.assignRole(buyer.accessToken, adminId, "admin"), "permission-denied"],
            [roleManagement.revokeRole(admin.accessToken, adminId.toUpperCase(), "admin"), "self-change"],
            [roleManagement.revokeRole(admin.accessToken, buyerId, "user"), "role-not-assignable"],
            [roleManagement.assignRole(admin.accessToken, absentId, "admin"), "invalid-target"],
            [roleManagement.assignRole(admin.accessToken, buyerId, "private-role-input"), "role-not-assignable"],
            [roleManagement.assignRole("private-invalid-token", buyerId, "admin"), "invalid-session"],
        ] as const) {
            await expect(result).resolves.toEqual({ status: reason });
        }
        await expect(roleCodes(buyerId)).resolves.toEqual(["user"]);
        await expect(roleCodes(adminId)).resolves.toEqual(["admin", "user"]);
        expect(await fixture.database("sessions").pluck("revoked_at")).toEqual([null, null]);
        const events: unknown[] = await audit();
        expect(events).toHaveLength(7);
        expect(events).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    actor_kind: "local-operator",
                    actor_user_id: null,
                    target_user_id: adminId,
                    outcome: "changed",
                }),
                expect.objectContaining({
                    actor_kind: "user",
                    actor_user_id: buyerId,
                    target_user_id: adminId,
                    reason: "permission-denied",
                }),
                expect.objectContaining({ actor_user_id: adminId, target_user_id: adminId, reason: "self-change" }),
                expect.objectContaining({ actor_user_id: adminId, role_code: null, reason: "role-not-assignable" }),
                expect.objectContaining({ actor_user_id: null, reason: "invalid-session" }),
            ]),
        );
        const serialized = JSON.stringify(events);
        for (const secret of [admin.accessToken, buyer.refreshToken, "private-role-input", "private-invalid-token"]) {
            expect(serialized).not.toContain(secret);
        }
    });

    it("при выдаче и снятии роли отзывает оба канала, а повтор сохраняет новые сессии", async () => {
        const actorId = await createAccount("admin");
        const targetId = await createAccount("buyer");
        const { sessions, roleManagement } = built;
        const firstSession = await sessions.create(actorId, "web");
        await bootstrap(actorId);
        expect((await request("admin", firstSession.accessToken)).statusCode).toBe(401);
        const actor = await sessions.create(actorId, "native");

        for (const [change, adminStatus, expectedRoles] of [
            [roleManagement.assignRole.bind(roleManagement), 200, ["admin", "user"]],
            [roleManagement.revokeRole.bind(roleManagement), 403, ["user"]],
        ] as const) {
            const previousWeb = await sessions.create(targetId, "web");
            const previousNative = await sessions.create(targetId, "native");
            await expect(change(actor.accessToken, targetId, "admin")).resolves.toEqual({ status: "changed" });
            await expect(roleCodes(targetId)).resolves.toEqual(expectedRoles);

            for (const [prior, refreshPath, extraHeaders, payload] of [
                [
                    previousWeb,
                    "/api/auth/refresh",
                    {
                        origin: "https://client.example",
                        "x-catalog-csrf": "1",
                        cookie: `__Host-iqos_refresh=${previousWeb.refreshToken}`,
                    },
                    {},
                ],
                [previousNative, "/api/auth/native/refresh", {}, { refreshToken: previousNative.refreshToken }],
            ] as const) {
                expect((await request("create", prior.accessToken)).statusCode).toBe(401);
                const refresh = await built.app.inject({
                    method: "POST",
                    url: refreshPath,
                    headers: { "x-forwarded-proto": "https", "content-type": "application/json", ...extraHeaders },
                    payload,
                });
                expect(refresh.statusCode).toBe(401);
                expect(refresh.json()).toMatchObject({ error: { code: "SESSION_INVALID" } });
            }

            const next = await sessions.create(targetId, "web");
            await expect(change(actor.accessToken, targetId, "admin")).resolves.toEqual({ status: "unchanged" });
            expect((await request("admin", next.accessToken)).statusCode).toBe(adminStatus);
            expect((await request("create", next.accessToken)).statusCode).toBe(200);
        }
        expect(await audit()).toEqual([
            expect.objectContaining({ actor_kind: "local-operator", outcome: "changed" }),
            expect.objectContaining({
                actor_user_id: actorId,
                target_user_id: targetId,
                action: "assign",
                outcome: "changed",
            }),
            expect.objectContaining({
                actor_user_id: actorId,
                target_user_id: targetId,
                action: "revoke",
                outcome: "changed",
            }),
        ]);
        await expect(fixture.database.migrate.down()).rejects.toThrow(/role audit history/u);
    });

    it("откатывает роль и отзыв сессий при ошибке записи аудита", async () => {
        const actorId = await createAccount("admin");
        const targetId = await createAccount("buyer");
        await bootstrap(actorId);
        const actor = await built.sessions.create(actorId, "web");
        const buyer = await built.sessions.create(targetId, "native");
        await fixture.database.raw(`
            CREATE TRIGGER reject_audit BEFORE INSERT ON role_audit
            BEGIN SELECT RAISE(ABORT, 'fixture audit failure'); END
        `);

        await expect(built.roleManagement.assignRole(actor.accessToken, targetId, "admin")).rejects.toThrow(
            /fixture audit failure/u,
        );

        await expect(roleCodes(targetId)).resolves.toEqual(["user"]);
        expect((await request("create", buyer.accessToken)).statusCode).toBe(200);
        expect(await audit()).toHaveLength(1);
    });

    it("сохраняет последнего администратора даже при другом источнике права назначения", async () => {
        const keeperId = await createAccount("admin");
        const actorId = await createAccount("buyer");
        await bootstrap(keeperId);
        const actor = await built.sessions.create(actorId, "web");
        await fixture.database.raw(`
            INSERT INTO role_permissions (role_id, permission_id)
            SELECT roles.id, permissions.id FROM roles CROSS JOIN permissions
            WHERE roles.code = 'user' AND permissions.code = 'roles.assign'
        `);

        await expect(built.roleManagement.revokeRole(actor.accessToken, keeperId, "admin")).resolves.toEqual({
            status: "last-admin",
        });

        await expect(roleCodes(keeperId)).resolves.toEqual(["admin", "user"]);
        expect(await audit()).toHaveLength(2);
    });

    it("сериализует взаимный отзыв двух администраторов через разные соединения", async () => {
        const firstId = await createAccount("first");
        const secondId = await createAccount("second");
        await bootstrap(firstId);
        const first = await built.sessions.create(firstId, "web");
        await built.roleManagement.assignRole(first.accessToken, secondId, "admin");
        const second = await built.sessions.create(secondId, "native");
        const other = createDatabase(fixture.filename);
        const otherRepository = new SqliteAuthorizationRepository(other);
        const otherService = new RoleManagementService({ repository: otherRepository, now, newId }, built.sessions);

        try {
            const results = await Promise.all([
                built.roleManagement.revokeRole(first.accessToken, secondId, "admin"),
                otherService.revokeRole(second.accessToken, firstId, "admin"),
            ]);

            expect(results.map(({ status }) => status).sort()).toEqual(["changed", "invalid-session"]);
            const remainingRoles = await Promise.all([roleCodes(firstId), roleCodes(secondId)]);
            expect(remainingRoles.filter((roles) => roles.includes("admin"))).toHaveLength(1);
            expect(await audit()).toHaveLength(4);
        } finally {
            await other.destroy();
        }
    });
});
