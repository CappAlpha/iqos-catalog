import { QueryClient } from "@tanstack/query-core";
import { when } from "mobx";
import { afterEach, expect, it, vi } from "vitest";

import { ApiError } from "@/shared/api";

import type { TFetchOrders } from "../../features/api/fetchOrders";
import { OrdersModel } from "../../features/model/ordersM";
import type { TOrdersPage } from "../../features/model/types";

const origin = "https://api.example.test";
const queryKey = ["orders", origin, "owner-a"] as const;
const client = new QueryClient();

const pageWith = (page: number, ids: string[], total = 24): TOrdersPage => ({
  items: ids.map((id) => ({
    id,
    date: "2026-01-02T03:04:05.000Z",
    totalPriceMinor: 21015,
    currencyId: "RUB",
    items: [],
  })),
  pagination: { page, limit: 10, total, totalPages: Math.ceil(total / 10) },
});

function setup() {
  const fetchOrders = vi.fn<TFetchOrders>();
  const orders = new OrdersModel(origin, fetchOrders, client);
  const ready = () => when(() => orders.state.status === "ready");
  return { orders, fetchOrders, ready };
}

afterEach(() => client.clear());

it("загружает историю только в открытой корзине или кабинете и использует общую страницу при переходе", async () => {
  const { orders, fetchOrders, ready } = setup();
  const first = pageWith(1, ["first"]);
  const second = pageWith(2, ["second"]);
  fetchOrders.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

  const closeGuestCart = orders.open();
  expect(fetchOrders).not.toHaveBeenCalled();
  closeGuestCart();
  orders.setOwner("owner-a");
  orders.orderCreated("first");
  expect(fetchOrders).not.toHaveBeenCalled();

  const closeCart = orders.open();
  await ready();
  expect(orders.recentOrderId).toBeNull();
  orders.setPage(0);
  orders.setPage(4);
  expect(fetchOrders).toHaveBeenCalledTimes(1);
  orders.setPage(2);
  await ready();
  closeCart();
  const closeAccount = orders.open();
  await ready();

  expect(orders.page).toBe(2);
  expect(orders.state).toEqual({ status: "ready", items: second.items });
  expect(fetchOrders.mock.calls.map((call) => call.slice(0, 3))).toEqual([
    ["owner-a", 1, 10],
    ["owner-a", 2, 10],
  ]);
  expect(client.getQueryData([...queryKey, 2, 10])).toBe(second);
  closeAccount();
});

it("отменяет предыдущую страницу и отбрасывает её поздний ответ", async () => {
  const { orders, fetchOrders, ready } = setup();
  const late = Promise.withResolvers<TOrdersPage>();
  const third = pageWith(3, ["third"]);
  fetchOrders
    .mockResolvedValueOnce(pageWith(1, ["first"]))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(third);
  orders.setOwner("owner-a");
  orders.open();
  await ready();

  orders.setPage(2);
  const signal = fetchOrders.mock.calls[1][3];
  orders.setPage(3);
  await ready();
  late.resolve(pageWith(2, ["late"]));
  await late.promise;

  expect(signal.aborted).toBe(true);
  expect(orders.page).toBe(3);
  expect(orders.state).toEqual({ status: "ready", items: third.items });
  expect(client.getQueryData([...queryKey, 2, 10])).toBeUndefined();
});

it("при выходе очищает кеш и не переносит запоздавшие заказы в другой аккаунт", async () => {
  const { orders, fetchOrders, ready } = setup();
  const late = Promise.withResolvers<TOrdersPage>();
  const nextOwner = pageWith(1, []);
  fetchOrders
    .mockResolvedValueOnce(pageWith(1, ["private"]))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(nextOwner);
  orders.setOwner("owner-a");
  orders.open();
  await ready();
  orders.setPage(2);
  const signal = fetchOrders.mock.calls[1][3];

  orders.setOwner(null);
  expect(orders.state.status).toBe("idle");
  expect(client.getQueriesData({ queryKey })).toEqual([]);
  expect(signal.aborted).toBe(true);
  orders.setOwner("owner-b");
  late.resolve(pageWith(2, ["late-private"]));
  await ready();

  expect(orders.page).toBe(1);
  expect(orders.recentOrderId).toBeNull();
  expect(orders.state).toEqual({ status: "ready", items: [] });
  expect(client.getQueriesData({ queryKey })).toEqual([]);
});

it("после покупки подсвечивает заказ до закрытия истории и повторяет только чтение после ошибки", async () => {
  const { orders, fetchOrders, ready } = setup();
  const updated = pageWith(1, ["other-purchase", "new-order"], 25);
  fetchOrders
    .mockResolvedValueOnce(pageWith(1, ["first"]))
    .mockResolvedValueOnce(pageWith(2, ["second"]))
    .mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"))
    .mockResolvedValueOnce(updated);
  orders.setOwner("owner-a");
  const closeCart = orders.open();
  await ready();
  orders.setPage(2);
  await ready();

  orders.orderCreated("new-order");
  await when(() => orders.state.status === "error");
  expect(client.getQueryState([...queryKey, 2, 10])?.isInvalidated).toBe(true);
  expect(orders.page).toBe(1);
  orders.retry();
  await ready();

  expect(orders.recentOrderId).toBe("new-order");
  expect(orders.state).toEqual({ status: "ready", items: updated.items });
  expect(fetchOrders.mock.calls.map(([, page]) => page)).toEqual([1, 2, 1, 1]);
  closeCart();
  const closeAccount = orders.open();
  await ready();
  expect(orders.recentOrderId).toBeNull();
  expect(orders.state).toEqual({ status: "ready", items: updated.items });
  closeAccount();
});

it("при отказе в доступе скрывает историю и очищает кеш только текущего владельца и стенда", async () => {
  const { orders, fetchOrders, ready } = setup();
  const otherStand = ["orders", "https://other.example.test", "owner-a", 1, 10];
  const otherOwner = ["orders", origin, "owner-b", 1, 10];
  client.setQueryData(otherStand, pageWith(1, ["stand"]));
  client.setQueryData(otherOwner, pageWith(1, ["owner"]));
  fetchOrders
    .mockResolvedValueOnce(pageWith(1, ["private"]))
    .mockRejectedValueOnce(new ApiError("PERMISSION_DENIED", 403));
  orders.setOwner("owner-a");
  const close = orders.open();
  await ready();

  orders.setPage(2);
  await when(() => orders.state.status === "denied");
  orders.retry();
  orders.orderCreated("new-order");
  close();
  orders.open();

  expect(orders.totalPages).toBe(0);
  expect(client.getQueriesData({ queryKey })).toEqual([]);
  expect(client.getQueryData(otherStand)).toBeDefined();
  expect(client.getQueryData(otherOwner)).toBeDefined();
  expect(fetchOrders).toHaveBeenCalledTimes(2);
});

it("переходит на последнюю существующую страницу по метаданным сервера", async () => {
  const { orders, fetchOrders, ready } = setup();
  const last = pageWith(2, ["last"], 11);
  fetchOrders
    .mockResolvedValueOnce(pageWith(1, ["first"]))
    .mockResolvedValueOnce(pageWith(3, [], 11))
    .mockResolvedValueOnce(last);
  orders.setOwner("owner-a");
  orders.open();
  await ready();

  orders.setPage(3);
  await ready();

  expect(orders.page).toBe(2);
  expect(orders.totalPages).toBe(2);
  expect(orders.state).toEqual({ status: "ready", items: last.items });
  expect(fetchOrders.mock.calls.map(([, page]) => page)).toEqual([1, 3, 2]);
});
