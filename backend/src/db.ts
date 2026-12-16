import { resolveSqlitePath } from "#src/config/env.config";
import { createOrdersDatabase } from "#src/orders/index";
import { access, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

async function runMigrations(command: string | undefined, sqlitePath: string | undefined): Promise<void> {
    if (command !== "migrate" && command !== "rollback") throw new Error("Expected migrate or rollback");
    if (command === "rollback" && !sqlitePath)
        throw new Error("Set SQLITE_PATH to the disposable database to roll back");

    const filename = resolveSqlitePath(sqlitePath);
    if (command === "migrate") {
        await mkdir(dirname(filename), { recursive: true });
    } else {
        await access(filename);
    }

    const database = createOrdersDatabase(filename);
    try {
        if (command === "migrate") {
            await database.raw("PRAGMA journal_mode = WAL");
            await database.migrate.latest();
            console.log("Order database migrations are up to date");
        } else {
            await database.migrate.rollback();
            console.log("Latest order database migration batch rolled back");
        }
    } finally {
        await database.destroy();
    }
}

try {
    await runMigrations(process.argv[2], process.env.SQLITE_PATH);
} catch (error) {
    console.error(error instanceof Error ? error.message : "Order database migration failed");
    process.exitCode = 1;
}
