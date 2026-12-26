import { afterEach, expect, it, vi } from "vitest";

import { createOrdersFetcher } from "../../features/api/fetchOrders";
import type { TWithUserAccess } from "../../features/model/types";

const origin = "https://api.example.test";
const history = {
  items: [
    {
      id: "server-order",
      date: "2026-01-02T03:04:05.000Z",
      totalPriceMinor: 21015,
      currencyId: "RUB",
      items: [
        {
          productId: "product",
          variantId: "variant",
          name: "Название в момент покупки",
          pictureUrl: null,
          unitPriceMinor: 21015,
          quantity: 1,
        },
      ],
    },
  ],
  pagination: { page: 2, limit: 10, total: 11, totalPages: 2 },
};

const withAccess: TWithUserAccess = (ownerId, request) => {
  expect(ownerId).toBe("owner-a");
  return request("test-access", new AbortController().signal);
};

afterEach(() => vi.unstubAllGlobals());

it("читает снимок покупки по Bearer и параметрам страницы без cookie и владельца в запросе", async () => {
  const fetch = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValue(Response.json(history));
  vi.stubGlobal("fetch", fetch);
  const read = createOrdersFetcher(origin, withAccess);

  await expect(
    read("owner-a", 2, 10, new AbortController().signal),
  ).resolves.toEqual(history);

  const [[request]] = fetch.mock.calls;
  expect(request.url).toBe(`${origin}/api/orders?page=2&limit=10`);
  expect(request.method).toBe("GET");
  expect(request.credentials).toBe("omit");
  expect(request.cache).toBe("no-store");
  expect(request.headers.get("authorization")).toBe("Bearer test-access");
});

it.each([
  { ...history, pagination: { ...history.pagination, page: 1 } },
  { ...history, items: [{ ...history.items[0], totalPriceMinor: 210.15 }] },
])(
  "отклоняет ответ с несовпадающей страницей или неверным снимком",
  async (body) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
    const read = createOrdersFetcher(origin, withAccess);

    await expect(
      read("owner-a", 2, 10, new AbortController().signal),
    ).rejects.toMatchObject({ code: "BAD_RESPONSE", status: 200 });
  },
);
