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
