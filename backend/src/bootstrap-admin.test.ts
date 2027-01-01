import { createDatabase } from "#src/shared/database/index";
import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { SqliteUserRepository } from "#src/users/infrastructure/index";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const EntryPoint = fileURLToPath(new URL("./bootstrap-admin.ts", import.meta.url));

function runCommand(...args: string[]) {
    return new Promise<{ code: number | string; output: string }>((resolve) => {
        execFile(process.execPath, ["--conditions=development", EntryPoint, ...args], (error, stdout, stderr) => {
            resolve({ code: error ? (error.code ?? "process-error") : 0, output: stdout + stderr });
        });
    });
}

it("назначает первого администратора однократно при конкуренции двух процессов CLI", async () => {
    const fixture = await createTemporaryDatabase();
    try {
        const { database, filename } = fixture;
        await database.migrate.up({ name: "001-create-orders" });
        await database.migrate.up({ name: "002-create-accounts" });
        const users = new SqliteUserRepository(database);
        const timestamp = new Date().toISOString();
        const firstId = randomUUID();
        const secondId = randomUUID();
        for (const [id, username] of [
            [firstId, "first"],
            [secondId, "second"],
        ] as const) {
            await users.create({
                id,
                username,
                usernameKey: username,
                passwordHash: "fixture",
                createdAt: timestamp,
                updatedAt: timestamp,
            });
        }
        await database.migrate.latest();
        await database.raw("PRAGMA journal_mode = WAL");

        const missingFile = filename + ".absent";
        expect((await runCommand(missingFile, firstId)).code).toBe(1);
        await expect(stat(missingFile)).rejects.toMatchObject({ code: "ENOENT" });
        expect((await runCommand("relative.sqlite", firstId)).output).toContain("Usage:");
        expect((await runCommand(filename, randomUUID())).output).toContain("No existing account");
        const results = await Promise.all([runCommand(filename, firstId), runCommand(filename, secondId)]);
        expect(results.map(({ code }) => code).sort()).toEqual([0, 1]);
        expect(results.find(({ code }) => code === 1)?.output).toContain("An administrator already exists");
        expect((await runCommand(filename, firstId)).output).toContain("An administrator already exists");

        await database.destroy();
        const reopened = createDatabase(filename);
        try {
            const adminIds = await reopened("user_roles")
                .join("roles", "roles.id", "user_roles.role_id")
                .where("roles.code", "admin")
                .pluck<string[]>("user_id");
            expect(adminIds).toHaveLength(1);
            expect([firstId, secondId]).toContain(adminIds[0]);
            expect(await reopened("user_roles").where("user_id", adminIds[0]).select()).toHaveLength(2);
            expect(
                await reopened("role_audit")
                    .where({ actor_kind: "local-operator", outcome: "changed" })
                    .pluck("target_user_id"),
            ).toEqual(adminIds);
            expect(
                await reopened("role_audit").where({ actor_kind: "local-operator", outcome: "denied" }).select(),
            ).toHaveLength(3);
        } finally {
            await reopened.destroy();
        }
    } finally {
        await fixture.dispose();
    }
}, 15_000);
