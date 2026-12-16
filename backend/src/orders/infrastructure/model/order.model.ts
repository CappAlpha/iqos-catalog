import { OrderItemModel } from "#src/orders/infrastructure/model/order-item.model";
import { Model } from "objection";

export class OrderModel extends Model {
    public static override tableName = "orders";

    public static override relationMappings = {
        items: {
            relation: Model.HasManyRelation,
            modelClass: OrderItemModel,
            join: { from: "orders.id", to: "order_items.order_id" },
        },
    };

    declare id: string;
    declare user_id: string;
    declare request_id: string;
    declare request_hash: string;
    declare catalog_version: string;
    declare currency_id: "RUB";
    declare total_price_minor: number;
    declare created_at: string;
    declare items: OrderItemModel[];
}
