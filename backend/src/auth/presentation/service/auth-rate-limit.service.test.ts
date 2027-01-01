import { createAuthRateLimit } from "#src/auth/presentation/service/auth-rate-limit.service";
import { expect, it } from "vitest";

it("сохраняет активные лимиты при заполнении счётчиков и освобождает ключи после истечения окна", () => {
    let time = 0;
    const limit = createAuthRateLimit(1, () => time);

    for (let index = 0; index < 4_096; index++) expect(limit(String(index))).toBe(0);
    expect(limit("new")).toBe(60);
    time = 59_999;

    expect(limit("new")).toBe(1);
    expect(limit("0")).toBe(1);
    time = 60_000;
    expect(limit("new")).toBe(0);
    expect(limit("0")).toBe(0);
});
