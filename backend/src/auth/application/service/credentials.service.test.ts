import { CredentialsService } from "#src/auth/application/service/credentials.service";
import { Argon2idPasswordAdapter } from "#src/auth/infrastructure/adapter/argon2id-password.adapter";
import { loadCommonPasswordCheck } from "#src/auth/infrastructure/adapter/common-passwords.adapter";
import { createDatabase } from "#src/shared/database/index";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { SqliteUserRepository } from "#src/users/infrastructure/index";
import { argon2, randomBytes, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const DATE = "2026-01-02T03:04:05.006Z";
const PASSWORD = "  Летний дождь ☂️ утром  ";

describe("Учётные данные", () => {
    let fixture: Awaited<ReturnType<typeof createTemporaryDatabase>>;
    let users: SqliteUserRepository;
    let credentials: CredentialsService;

    beforeEach(async () => {
        fixture = await createTemporaryDatabase();
        await fixture.database.migrate.latest();
        users = new SqliteUserRepository(fixture.database);
        credentials = new CredentialsService({
            users,
            hasher: new Argon2idPasswordAdapter(randomBytes),
            isCommonPassword: await loadCommonPasswordCheck(),
            now: () => new Date(DATE),
            newUserId: randomUUID,
        });
    });

    afterEach(async () => {
        await fixture?.dispose();
    });

    it("сохраняет регистр логина для показа и проверяет точный пароль с пробелами и Unicode", async () => {
        const prepared = await credentials.prepareRegistration(" \nMiX.ed_7- \t", PASSWORD);
        if (prepared.status !== "ready") throw new Error("Expected valid registration data");
        const result = await prepared.save(users);
        if (result.status !== "created") throw new Error("Expected a new user");
        const profile = { id: result.user.id, username: "MiX.ed_7-", createdAt: DATE, updatedAt: DATE };

        expect(result.user).toEqual(profile);
        expect(await users.findById(result.user.id)).toEqual(profile);
        expect(await credentials.verifyCredentials("  mix.ED_7-  ", PASSWORD)).toEqual(profile);
        expect(await credentials.verifyCredentials("mix.ed_7-", PASSWORD.trim())).toBeNull();
        expect(await credentials.verifyCredentials("mix.ed_7-", PASSWORD.toLowerCase())).toBeNull();
        expect(await credentials.verifyCredentials("unknown", PASSWORD)).toBeNull();
    });

    it("считает длину в символах Unicode и блокирует распространённый пароль локально", async () => {
        const unicode = "😀А".repeat(7);

        expect(await credentials.prepareRegistration("ab", PASSWORD)).toEqual({ status: "invalid-username" });
        expect(await credentials.prepareRegistration("a".repeat(33), PASSWORD)).toEqual({ status: "invalid-username" });
        expect(await credentials.prepareRegistration("юзер", PASSWORD)).toEqual({ status: "invalid-username" });
        expect(await credentials.prepareRegistration("abc", unicode)).toEqual({ status: "invalid-password" });
        expect(await credentials.prepareRegistration("abc", "😀a".repeat(64) + "z")).toEqual({
            status: "invalid-password",
        });
        expect(await credentials.prepareRegistration("abc", PASSWORD + "\ud800")).toEqual({
            status: "invalid-password",
        });
        expect(await credentials.prepareRegistration("abc", " 123456789012345 ")).toEqual({
            status: "common-password",
        });
        expect(await credentials.prepareRegistration("abc", " ".repeat(15))).toEqual({ status: "common-password" });
        expect(await credentials.prepareRegistration("abc", unicode + "z")).toHaveProperty("status", "ready");
        expect(await credentials.prepareRegistration("A".repeat(32), "😀a".repeat(63) + "Бy")).toHaveProperty(
            "status",
            "ready",
        );
    });

    it("разрешает только одну конкурентную регистрацию для нормализованного логина", async () => {
        const otherConnection = createDatabase(fixture.filename);

        async function register(username: string, repository: SqliteUserRepository) {
            const prepared = await credentials.prepareRegistration(username, PASSWORD);
            if (prepared.status !== "ready") throw new Error("Expected valid registration data");
            return prepared.save(repository);
        }

        try {
            const results = await Promise.all([
                register(" Buyer ", users),
                register("bUYEr", new SqliteUserRepository(otherConnection)),
            ]);

            expect(results.map(({ status }) => status).sort()).toEqual(["created", "duplicate"]);
            expect(await fixture.database("users").pluck("username_key")).toEqual(["buyer"]);
        } finally {
            await otherConnection.destroy();
        }
    });

    it("позволяет сохранить подготовленный аккаунт в транзакции вызывающего сценария", async () => {
        const prepared = await credentials.prepareRegistration("Buyer", PASSWORD);
        if (prepared.status !== "ready") throw new Error("Expected valid registration data");

        await expect(
            fixture.database.transaction(async (transaction) => {
                await expect(prepared.save(new SqliteUserRepository(transaction))).resolves.toMatchObject({
                    status: "created",
                });
                throw new Error("Abort fixture transaction");
            }),
        ).rejects.toThrow("Abort fixture transaction");

        expect(await users.findCredentials("buyer")).toBeNull();
        await expect(prepared.save(users)).resolves.toMatchObject({ status: "created" });
    });

    it("обновляет параметры хеша только после успешной проверки пароля", async () => {
        const salt = randomBytes(16);
        const tag = await promisify(argon2)("argon2id", {
            message: PASSWORD,
            nonce: salt,
            memory: 8192,
            passes: 2,
            parallelism: 1,
            tagLength: 32,
        });
        const oldHash = `$argon2id$v=19$m=8192,t=2,p=1$${salt.toString("base64").slice(0, -2)}$${tag.toString("base64").slice(0, -1)}`;
        const createdAt = "2026-01-01T04:05:06.007Z";
        const result = await users.create({
            id: randomUUID(),
            username: "Buyer",
            usernameKey: "buyer",
            passwordHash: oldHash,
            createdAt,
            updatedAt: createdAt,
        });
        if (result.status !== "created") throw new Error("Expected a new test user");

        expect(await credentials.verifyCredentials("buyer", PASSWORD.trim())).toBeNull();
        expect((await users.findCredentials("buyer"))?.passwordHash).toBe(oldHash);
        expect(await credentials.verifyCredentials("buyer", PASSWORD)).toEqual({ ...result.user, updatedAt: DATE });

        const updated = await users.findCredentials("buyer");
        expect(updated?.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/u);
        expect(await credentials.verifyCredentials("buyer", PASSWORD)).toEqual({ ...result.user, updatedAt: DATE });
    });
});
