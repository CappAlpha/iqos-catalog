import {
    Argon2idPasswordAdapter,
    PasswordHasherBusyError,
} from "#src/auth/infrastructure/adapter/argon2id-password.adapter";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

const PASSWORD = "the fallen pine 🌲 by the ravine";

describe("Argon2id", () => {
    it("использует уникальную соль и проверяет оба хеша одного пароля", async () => {
        const adapter = new Argon2idPasswordAdapter(randomBytes);
        const [first, second] = await Promise.all([adapter.hash(PASSWORD), adapter.hash(PASSWORD)]);

        expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/u);
        expect(first.split("$")[4]).not.toBe(second.split("$")[4]);
        expect(await adapter.verify(PASSWORD, first)).toBe("valid");
        expect(await adapter.verify(PASSWORD, second)).toBe("valid");
        expect(await adapter.verify(PASSWORD + "!", first)).toBe("invalid");
        expect(await adapter.verify(PASSWORD, null)).toBe("invalid");
    });

    it("отклоняет хеш с повреждённым форматом или неограниченными параметрами", async () => {
        const adapter = new Argon2idPasswordAdapter(randomBytes);
        const hash = await adapter.hash(PASSWORD);

        for (const invalid of ["", hash + "\n", hash.replace("argon2id", "argon2i"), hash.replace("19456", "65537")]) {
            expect(await adapter.verify(PASSWORD, invalid)).toBe("invalid");
        }
    });

    it("отклоняет запрос сверх двух активных операций и восьми ожидающих и освобождает очередь", async () => {
        const adapter = new Argon2idPasswordAdapter(randomBytes);
        const queued = Promise.all(Array.from({ length: 10 }, () => adapter.hash(PASSWORD)));

        await expect(adapter.hash(PASSWORD)).rejects.toBeInstanceOf(PasswordHasherBusyError);

        expect(await queued).toHaveLength(10);
        await expect(adapter.hash(PASSWORD)).resolves.toContain("argon2id");
    });
});
