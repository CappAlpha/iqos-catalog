import { Model } from "objection";

export class OrderItemModel extends Model {
    public static override tableName = "order_items";

    declare id: number;
    declare order_id: string;
    declare position: number;
    declare product_id: string;
    declare variant_id: string;
    declare name: string;
    declare picture_url: string | null;
    declare unit_price_minor: number;
    declare quantity: number;
}
