export interface IOrderItem {
    readonly productId: string;
    readonly variantId: string;
    readonly name: string;
    readonly pictureUrl: string | null;
    readonly unitPriceMinor: number;
    readonly quantity: number;
}

export interface IOrder {
    readonly id: string;
    readonly date: string;
    readonly currencyId: "RUB";
    readonly totalPriceMinor: number;
    readonly items: readonly IOrderItem[];
}
