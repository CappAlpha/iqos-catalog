import type {
    IOrderPage,
    IOrderRepository,
    IStoredOrder,
    TSaveOrderResult,
} from "#src/orders/application/interface/order-repository.interface";
import { OrderStorageBusyError } from "#src/orders/application/type/order-storage-error.type";
import type { IOrder } from "#src/orders/domain/type/order.type";
import { OrderItemModel } from "#src/orders/infrastructure/model/order-item.model";
import { OrderModel } from "#src/orders/infrastructure/model/order.model";
import type { Knex } from "knex";
import { DBError } from "objection";

function toOrder(row: OrderModel): IOrder {
    return {
        id: row.id,
        date: row.created_at,
        currencyId: row.currency_id,
        totalPriceMinor: row.total_price_minor,
        items: row.items.map((item) => ({
            productId: item.product_id,
            variantId: item.variant_id,
            name: item.name,
            pictureUrl: item.picture_url,
            unitPriceMinor: item.unit_price_minor,
            quantity: item.quantity,
        })),
    };
}

function selectOrders(transaction: Knex.Transaction) {
    return OrderModel.query(transaction)
        .withGraphFetched("items")
        .modifyGraph("items", (query) => {
            query.orderBy(["order_id", "position"]);
        });
}

function getSqliteError(error: unknown): { code: string; message: string } | null {
    const nativeError: unknown = error instanceof DBError ? error.nativeError : error;
    if (nativeError instanceof Error && "code" in nativeError && typeof nativeError.code === "string") {
        return { code: nativeError.code, message: nativeError.message };
    }

    return null;
}

export class SqliteOrderRepository implements IOrderRepository {
    private readonly database: Knex;

    public constructor(database: Knex) {
        this.database = database;
    }

    public async findByRequestId(requestId: string): Promise<IStoredOrder | null> {
        return this.inTransaction(async (transaction) => {
            const row = await selectOrders(transaction).findOne({ request_id: requestId });
            if (!row) return null;

            return {
                requestId: row.request_id,
                requestHash: row.request_hash,
                catalogVersion: row.catalog_version,
                order: toOrder(row),
            };
        });
    }

    public async save(record: IStoredOrder): Promise<TSaveOrderResult> {
        const { order } = record;

        try {
            await this.inTransaction(async (transaction) => {
                await OrderModel.query(transaction).insert({
                    id: order.id,
                    request_id: record.requestId,
                    request_hash: record.requestHash,
                    catalog_version: record.catalogVersion,
                    currency_id: order.currencyId,
                    total_price_minor: order.totalPriceMinor,
                    created_at: order.date,
                });

                for (const [position, item] of order.items.entries()) {
                    await OrderItemModel.query(transaction).insert({
                        order_id: order.id,
                        position,
                        product_id: item.productId,
                        variant_id: item.variantId,
                        name: item.name,
                        picture_url: item.pictureUrl,
                        unit_price_minor: item.unitPriceMinor,
                        quantity: item.quantity,
                    });
                }
            });
        } catch (error) {
            const sqliteError = getSqliteError(error);
            if (
                sqliteError?.code !== "SQLITE_CONSTRAINT_UNIQUE" ||
                !sqliteError.message.endsWith("UNIQUE constraint failed: orders.request_id")
            ) {
                throw error;
            }

            const existing = await this.findByRequestId(record.requestId);
            if (!existing) throw error;

            return existing.requestHash === record.requestHash
                ? { status: "replayed", order: existing.order }
                : { status: "conflict" };
        }

        return { status: "created", order };
    }

    public async listPage(page: number, limit: number): Promise<IOrderPage> {
        const offset = (page - 1) * limit;
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
            throw new RangeError("Invalid order page or limit");
        }
        if (!Number.isSafeInteger(offset)) throw new RangeError("Order page offset exceeds the safe integer range");

        return this.inTransaction(async (transaction) => {
            const count = await transaction(OrderModel.tableName).count<{ total: number }>("* as total").first();
            const rows = await selectOrders(transaction)
                .orderBy([
                    { column: "created_at", order: "desc" },
                    { column: "id", order: "desc" },
                ])
                .limit(limit)
                .offset(offset);

            return { items: rows.map(toOrder), total: count?.total ?? 0 };
        });
    }

    private async inTransaction<T>(operation: (transaction: Knex.Transaction) => Promise<T>): Promise<T> {
        try {
            return await this.database.transaction(operation);
        } catch (error) {
            const code = getSqliteError(error)?.code;
            const isPoolTimeout = error instanceof Error && error.name === "KnexTimeoutError";
            if (isPoolTimeout || (code && /^SQLITE_(?:BUSY|LOCKED)(?:_|$)/u.test(code))) {
                throw new OrderStorageBusyError(error);
            }

            throw error;
        }
    }
}
