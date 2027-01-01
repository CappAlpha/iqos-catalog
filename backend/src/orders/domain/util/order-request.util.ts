import { MAX_ORDER_ITEMS, MAX_ORDER_ITEM_QUANTITY } from "#src/orders/domain/util/order-total.util";
import { createHash } from "node:crypto";

export const OrderRequestIdPattern = /^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$/u;
export const MAX_ORDER_PAGE_SIZE = 50;

interface IRequestedOrderItem {
    readonly variantId: string;
    readonly quantity: number;
}

export interface ICreateOrderRequest {
    readonly requestId: string;
    readonly catalogVersion: string;
    readonly items: readonly IRequestedOrderItem[];
}

export function isValidOrderRequest({ requestId, catalogVersion, items }: ICreateOrderRequest): boolean {
    if (
        !OrderRequestIdPattern.test(requestId) ||
        !catalogVersion ||
        items.length === 0 ||
        items.length > MAX_ORDER_ITEMS
    ) {
        return false;
    }

    const variants = new Set<string>();
    for (const { variantId, quantity } of items) {
        if (!variantId || variants.has(variantId)) return false;
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ORDER_ITEM_QUANTITY) return false;
        variants.add(variantId);
    }
    return true;
}

export function createOrderRequestHash({ catalogVersion, items }: ICreateOrderRequest): string {
    const pairs = items.map(({ variantId, quantity }) => [variantId, quantity] as const);
    pairs.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return createHash("sha256")
        .update(JSON.stringify([catalogVersion, pairs]), "utf8")
        .digest("hex");
}

export function isValidOrderPage(page: number, limit: number): boolean {
    return (
        Number.isSafeInteger(page) &&
        page >= 1 &&
        Number.isInteger(limit) &&
        limit >= 1 &&
        limit <= MAX_ORDER_PAGE_SIZE &&
        Number.isSafeInteger((page - 1) * limit)
    );
}
