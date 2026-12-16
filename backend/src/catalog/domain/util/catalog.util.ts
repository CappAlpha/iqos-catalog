import type { IProduct, TCatalogSource } from "#src/catalog/domain/type/catalog.type";
import { createHash } from "node:crypto";

function hashJson(value: readonly unknown[]): string {
    return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

export function createVariantId(productId: string, name: string): string {
    return `v1_${hashJson([productId.trim(), name.trim()])}`;
}

export function createCatalogVersion(
    source: TCatalogSource,
    canCheckout: boolean,
    products: readonly IProduct[],
): string {
    const rows = [...products]
        .sort((left, right) => {
            if (left.variantId === right.variantId) return 0;
            return left.variantId < right.variantId ? -1 : 1;
        })
        .map(({ variantId, unitPriceMinor, currencyId, available }) => [
            variantId,
            unitPriceMinor,
            currencyId,
            available,
        ]);

    return `c1_${hashJson([source, canCheckout, rows])}`;
}

export function parseUnitPriceMinor(value: string | null): number | null {
    if (value === null || !/^\d+(?:[.,]\d{1,2})?$/u.test(value)) return null;

    const [whole, fraction = ""] = value.split(/[.,]/u);
    const price = Number(`${whole}${fraction.padEnd(2, "0")}`);
    return Number.isSafeInteger(price) ? price : null;
}
