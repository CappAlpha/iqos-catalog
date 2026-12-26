import { bootstrapAdmin, normalizeUserId } from "#src/authorization/index";
import { SqliteAuthorizationRepository } from "#src/authorization/infrastructure/index";
import { assertDatabaseSchema, createDatabase, DatabaseSchemaError } from "#src/shared/database/index";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";

async function runBootstrap(args: string[]): Promise<void> {
    const [filename, userId] = args;
    if (args.length !== 2 || !filename || !isAbsolute(filename) || !userId || !normalizeUserId(userId)) {
        console.error("Usage: bootstrap-admin <absolute SQLite file path> <user UUID>");
        process.exitCode = 1;
        return;
    }

    if (!(await stat(filename)).isFile()) throw new DatabaseSchemaError("Specify an existing SQLite file.");

    const database = createDatabase(filename);
    try {
        await assertDatabaseSchema(database);
        const result = await bootstrapAdmin(userId, {
            repository: new SqliteAuthorizationRepository(database),
            now: Date.now,
            newId: randomUUID,
        });
        if (result.status === "changed") {
            console.log("The first administrator was assigned. Sign in again to use the new role.");
            return;
        }

        const message =
            result.status === "admin-already-exists"
                ? "An administrator already exists."
                : "No existing account matches the supplied UUID.";
        console.error(message);
        process.exitCode = 1;
    } finally {
        await database.destroy();
    }
}

try {
    await runBootstrap(process.argv.slice(2));
} catch (error) {
    console.error(error instanceof DatabaseSchemaError ? error.message : "First administrator assignment failed.");
    process.exitCode = 1;
}
