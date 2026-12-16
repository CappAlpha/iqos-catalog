import { createDatabase } from "#src/shared/database/index";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";

const BACKEND_ROOT = resolve(import.meta.dirname, "../../../..");

export async function createTemporaryDatabase() {
    const directory = await mkdtemp(join(BACKEND_ROOT, ".sqlite-test-"));
    const filename = join(directory, "catalog.sqlite");
    const database = createDatabase(filename);

    return {
        filename,
        database,
        async dispose() {
            await database.destroy();
            for (const suffix of ["", "-shm", "-wal", "-journal"]) {
                try {
                    await unlink(filename + suffix);
                } catch (error) {
                    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
                }
            }
            await rmdir(directory);
        },
    };
}
