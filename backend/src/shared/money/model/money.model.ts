import currency from "currency.js";

const MAX_MINOR = Number.MAX_SAFE_INTEGER;

// Calculations use whole kopecks, so the library never needs to scale by 100.
const MinorUnitOptions = { fromCents: true, precision: 0 } as const;

export class Money {
    public readonly minor: number;

    private constructor(minor: number) {
        this.minor = minor;
    }

    public static fromMinor(minor: number): Money {
        if (!Number.isSafeInteger(minor) || minor < 0) {
            throw new RangeError("Price must be a non-negative safe integer in minor units");
        }

        return new Money(minor);
    }

    public static parseRub(value: string | null): Money | null {
        if (value === null || !/^\d+(?:[.,]\d{1,2})?$/u.test(value)) return null;

        const [whole, fraction = ""] = value.split(/[.,]/u);
        const minor = Number(`${whole}${fraction.padEnd(2, "0")}`);
        return Number.isSafeInteger(minor) ? new Money(minor) : null;
    }

    public add(other: Money): Money {
        if (other.minor > MAX_MINOR - this.minor) throw new RangeError("Total price exceeds the safe integer range");

        return new Money(currency(this.minor, MinorUnitOptions).add(other.minor).intValue);
    }

    public multiply(quantity: number): Money {
        if (!Number.isSafeInteger(quantity) || quantity <= 0)
            throw new RangeError("Quantity must be a positive integer");
        if (this.minor > Math.floor(MAX_MINOR / quantity)) {
            throw new RangeError("Line price exceeds the safe integer range");
        }

        return new Money(currency(this.minor, MinorUnitOptions).multiply(quantity).intValue);
    }
}
