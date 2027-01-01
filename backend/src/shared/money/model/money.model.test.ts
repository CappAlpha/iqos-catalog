import { Money } from "#src/shared/money/model/money.model";
import { describe, expect, it } from "vitest";

describe("Денежные значения", () => {
    it.each([
        ["0", 0],
        ["01.5", 150],
        ["19,99", 1_999],
        ["90071992547409.91", Number.MAX_SAFE_INTEGER],
    ])("преобразует цену %s в %d копеек", (value, minor) => {
        expect(Money.parseRub(value)?.minor).toBe(minor);
    });

    it.each([null, "", "-1", "+1", "1.001", "1e3", "1 200", "NaN", "90071992547409.92"])(
        "отклоняет цену %s",
        (value) => {
            expect(Money.parseRub(value)).toBeNull();
        },
    );

    it("сохраняет точность на верхней границе без перевода в рубли", () => {
        const almostMax = Money.fromMinor(Number.MAX_SAFE_INTEGER - 1);
        const max = almostMax.add(Money.fromMinor(1));

        expect(max.minor).toBe(Number.MAX_SAFE_INTEGER);
        expect(max.multiply(1).minor).toBe(Number.MAX_SAFE_INTEGER);
        expect(() => max.add(Money.fromMinor(1))).toThrow(RangeError);
        expect(() => max.multiply(2)).toThrow(RangeError);
    });
});
