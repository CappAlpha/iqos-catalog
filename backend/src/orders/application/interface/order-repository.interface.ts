import type { IOrder } from "#src/orders/domain/type/order.type";

export interface IStoredOrder {
    readonly userId: string;
    readonly requestId: string;
    readonly requestHash: string;
    readonly catalogVersion: string;
    readonly order: IOrder;
}

export type TSaveOrderResult =
    | { readonly status: "created"; readonly order: IOrder }
    | { readonly status: "replayed"; readonly order: IOrder }
    | { readonly status: "conflict" };

export interface IOrderPage {
    readonly items: readonly IOrder[];
    readonly total: number;
}

export interface IOrderRepository {
    findByRequestId(userId: string, requestId: string): Promise<IStoredOrder | null>;
    save(record: IStoredOrder): Promise<TSaveOrderResult>;
    listPage(userId: string, page: number, limit: number): Promise<IOrderPage>;
}
