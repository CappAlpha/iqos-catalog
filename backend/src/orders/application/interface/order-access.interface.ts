import type { TAccessDenial, TPermission } from "#src/authorization/index";
import type { IOrderRepository } from "#src/orders/application/interface/order-repository.interface";

export interface IOrderAccess {
    run<T>(
        mode: "read" | "write",
        token: string,
        permission: TPermission,
        operation: (userId: string, orders: IOrderRepository) => Promise<T>,
    ): Promise<T | TAccessDenial>;
}
