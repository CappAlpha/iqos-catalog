import type { IOrderItem } from "#src/orders/domain/type/order.type";
import { Money } from "#src/shared/money/index";

export const MAX_ORDER_ITEMS = 500;
export const MAX_ORDER_ITEM_QUANTITY = 999;

export function calculateOrderTotal(items: readonly Pick<IOrderItem, "unitPriceMinor" | "quantity">[]): number {
    if (items.length === 0 || items.length > MAX_ORDER_ITEMS) {
        throw new RangeError("Order must contain between 1 and 500 items");
    }

    let total = Money.fromMinor(0);
    for (const { unitPriceMinor, quantity } of items) {
        if (quantity > MAX_ORDER_ITEM_QUANTITY) throw new RangeError("Order item quantity cannot exceed 999");

        total = total.add(Money.fromMinor(unitPriceMinor).multiply(quantity));
    }

    return total.minor;
}
