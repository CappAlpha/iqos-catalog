import { calculateOrderTotal } from "#src/orders/domain/util/order-total.util";
import { describe, expect, it } from "vitest";

describe("Расчёт итоговой стоимости заказа", () => {
    it("складывает копейки и умножает цену на количество точно", () => {
        expect(
            calculateOrderTotal([
                { unitPriceMinor: 10, quantity: 1 },
                { unitPriceMinor: 20, quantity: 1 },
            ]),
        ).toBe(30);
        expect(calculateOrderTotal([{ unitPriceMinor: 1_999, quantity: 3 }])).toBe(5_997);
        expect(
            calculateOrderTotal([
                { unitPriceMinor: 21_000, quantity: 2 },
                { unitPriceMinor: 200_000, quantity: 1 },
            ]),
        ).toBe(242_000);
    });

    it.each([0, -1, 0.1, 1_000, NaN, Infinity])("отклоняет количество %s", (quantity) => {
        expect(() => calculateOrderTotal([{ unitPriceMinor: 1, quantity }])).toThrow(RangeError);
    });

    it.each([-1, 0.1, Number.MAX_SAFE_INTEGER + 1])("отклоняет невалидную цену %s", (unitPriceMinor) => {
        expect(() => calculateOrderTotal([{ unitPriceMinor, quantity: 1 }])).toThrow(RangeError);
    });

    it("применяет ограничения на число позиций и количество каждого варианта", () => {
        const items = Array.from({ length: 500 }, () => ({ unitPriceMinor: 1, quantity: 999 }));

        expect(calculateOrderTotal(items)).toBe(499_500);
        expect(() => calculateOrderTotal([...items, { unitPriceMinor: 1, quantity: 1 }])).toThrow(RangeError);
        expect(() => calculateOrderTotal([])).toThrow(RangeError);
    });

    it("отклоняет переполнение стоимости позиции и всего заказа", () => {
        const max = { unitPriceMinor: Number.MAX_SAFE_INTEGER, quantity: 1 };

        expect(calculateOrderTotal([max])).toBe(Number.MAX_SAFE_INTEGER);
        expect(() => calculateOrderTotal([{ ...max, quantity: 2 }])).toThrow(RangeError);
        expect(() => calculateOrderTotal([max, { unitPriceMinor: 1, quantity: 1 }])).toThrow(RangeError);
    });
});
