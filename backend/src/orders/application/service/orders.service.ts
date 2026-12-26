import { Permission, type TAccessDenial } from "#src/authorization/index";
import type { CatalogService, ICatalogSnapshot } from "#src/catalog/index";
import type { IOrderAccess } from "#src/orders/application/interface/order-access.interface";
import type { IStoredOrder, TSaveOrderResult } from "#src/orders/application/interface/order-repository.interface";
import type { IOrderItem } from "#src/orders/domain/type/order.type";
import {
    createOrderRequestHash,
    isValidOrderPage,
    isValidOrderRequest,
    type ICreateOrderRequest,
} from "#src/orders/domain/util/order-request.util";
import { calculateOrderTotal } from "#src/orders/domain/util/order-total.util";

interface IOrdersDependencies {
    readonly access: IOrderAccess;
    readonly catalog: Pick<CatalogService, "getForCheckout">;
    readonly now: () => Date;
    readonly newOrderId: () => string;
}

type TCatalogRejection =
    | { readonly status: "catalog-unavailable" }
    | { readonly status: "checkout-unavailable" }
    | { readonly status: "catalog-changed" }
    | { readonly status: "item-unavailable"; readonly variantIds: readonly string[] };

type TCreateOrderResult = TSaveOrderResult | TCatalogRejection | TAccessDenial | { readonly status: "invalid-request" };

function priceOrder(
    snapshot: ICatalogSnapshot | null,
    request: ICreateOrderRequest,
): { status: "ready"; items: IOrderItem[] } | TCatalogRejection {
    if (!snapshot) return { status: "catalog-unavailable" };
    if (!snapshot.response.canCheckout) return { status: "checkout-unavailable" };

    const items: IOrderItem[] = [];
    const unavailable: string[] = [];
    for (const { variantId, quantity } of request.items) {
        const product = snapshot.productsByVariantId.get(variantId);
        if (!product?.available) {
            unavailable.push(variantId);
            continue;
        }

        const { productId, name, pictureUrl, unitPriceMinor } = product;
        items.push({ productId, variantId, name, pictureUrl, unitPriceMinor, quantity });
    }

    if (unavailable.length > 0) return { status: "item-unavailable", variantIds: unavailable };
    if (request.catalogVersion !== snapshot.response.catalogVersion) return { status: "catalog-changed" };
    return { status: "ready", items };
}

export class OrdersService {
    private readonly dependencies: IOrdersDependencies;

    public constructor(dependencies: IOrdersDependencies) {
        this.dependencies = dependencies;
    }

    public async create(token: string, request: ICreateOrderRequest): Promise<TCreateOrderResult> {
        if (!isValidOrderRequest(request)) return { status: "invalid-request" };

        const { access, catalog, now, newOrderId } = this.dependencies;
        const requestId = request.requestId.toLowerCase();
        const requestHash = createOrderRequestHash(request);
        const findAttempt = () =>
            access.run("read", token, Permission.OrdersCreate, async (userId, orders) => {
                const existing = await orders.findByRequestId(userId, requestId);
                return this.resolveAttempt(existing, requestHash);
            });

        const attempt = await findAttempt();
        if (attempt) return attempt;

        const priced = priceOrder(await catalog.getForCheckout(), request);
        if (priced.status !== "ready") {
            return (await findAttempt()) ?? priced;
        }

        let totalPriceMinor: number;
        try {
            totalPriceMinor = calculateOrderTotal(priced.items);
        } catch (error) {
            if (error instanceof RangeError) return (await findAttempt()) ?? { status: "invalid-request" };
            throw error;
        }

        return access.run("write", token, Permission.OrdersCreate, (userId, orders) =>
            orders.save({
                userId,
                requestId,
                requestHash,
                catalogVersion: request.catalogVersion,
                order: {
                    id: newOrderId(),
                    date: now().toISOString(),
                    currencyId: "RUB",
                    totalPriceMinor,
                    items: priced.items,
                },
            }),
        );
    }

    public async list(token: string, page: number, limit: number) {
        if (!isValidOrderPage(page, limit)) return { status: "invalid-request" } as const;

        return this.dependencies.access.run("read", token, Permission.OrdersReadOwn, async (userId, orders) => {
            const { items, total } = await orders.listPage(userId, page, limit);
            return {
                status: "listed",
                history: { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } },
            } as const;
        });
    }

    private resolveAttempt(existing: IStoredOrder | null, requestHash: string): TSaveOrderResult | null {
        if (!existing) return null;

        return existing.requestHash === requestHash
            ? { status: "replayed", order: existing.order }
            : { status: "conflict" };
    }
}
