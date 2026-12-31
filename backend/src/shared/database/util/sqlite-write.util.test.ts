import { createTemporaryDatabase } from "#src/shared/database/testing/temporary-database.fixture";
import { writeSqliteTransaction } from "#src/shared/database/util/sqlite-write.util";
import { expect, it } from "vitest";

it("откатывает сбой вложенной записи с сохранением внешней транзакции", async () => {
    const fixture = await createTemporaryDatabase();
    const { database } = fixture;
    try {
        await database.schema.createTable("records", (table) => {
            table.integer("id").primary();
        });

        await database.transaction(async (outer) => {
            await outer("records").insert({ id: 1 });

            await expect(
                writeSqliteTransaction(outer, "records", async (inner) => {
                    await inner("records").insert({ id: 2 });
                    await inner("records").insert({ id: 2 });
                }),
            ).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT_PRIMARYKEY" });

            await outer("records").insert({ id: 3 });
        });

        expect(await database("records").orderBy("id").pluck("id")).toEqual([1, 3]);
    } finally {
        await fixture.dispose();
    }
});
