import type { IOrder } from "#src/orders/domain/type/order.type";

export interface IStoredOrder {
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
    findByRequestId(requestId: string): Promise<IStoredOrder | null>;
    save(record: IStoredOrder): Promise<TSaveOrderResult>;
    listPage(page: number, limit: number): Promise<IOrderPage>;
}
