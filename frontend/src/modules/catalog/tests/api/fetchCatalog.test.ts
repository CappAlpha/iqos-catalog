import { afterEach, expect, it, vi } from "vitest";

import {
  fetchCatalog,
  fetchCatalogAvailability,
} from "../../features/api/fetchCatalog";
import type {
  TCatalogMetadata,
  TCatalogPage,
  TCatalogPageRequest,
  TProduct,
} from "../../features/model/types";

vi.mock("@/shared/config/env", () => ({
  API_ORIGIN: "https://api.example.test",
}));

const product: TProduct = {
  productId: "BV004454",
  variantId: `v1_${"1".repeat(64)}`,
  name: "Стики, пачка",
  description: "<p>Название &amp; состав<br />Формат</p>",
  unitPriceMinor: 21015,
  currencyId: "RUB",
  available: true,
  categoryId: "sticks",
  categoryTitle: null,
  pictureUrl: null,
  url: null,
};
const metadata: TCatalogMetadata = {
  source: "local",
  canCheckout: true,
  catalogVersion: `c1_${"2".repeat(64)}`,
  fetchedAt: 12345,
};
const catalog: TCatalogPage = {
  ...metadata,
  groups: [
    {
      id: "size:BV004454",
      baseName: "Стики",
      type: "size",
      variants: [{ ...product, variantLabel: "Пачка" }],
    },
  ],
  categoryFilters: [],
  pagination: { page: 1, total: 1, totalPages: 1 },
};
const selection: TCatalogPageRequest = {
  page: 1,
  categories: "10,20",
  sort: "priceDesc",
};

const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

afterEach(() => vi.unstubAllGlobals());

it.each(["local", "primary", "reserve"] as const)(
  "читает публичный снимок %s через HTTPS",
  async (source) => {
    const snapshot = { ...catalog, source, canCheckout: source !== "reserve" };
    const fetch = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValue(json(snapshot));
    vi.stubGlobal("fetch", fetch);

    await expect(
      fetchCatalog(selection, new AbortController().signal),
    ).resolves.toEqual(snapshot);

    const request = fetch.mock.calls[0][0];
    const url = new URL(request.url);
    expect(url.pathname).toBe("/api/catalog");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: "1",
      cat: "10,20",
      sort: "priceDesc",
    });
    expect(request.credentials).toBe("omit");
    expect(request.headers.has("authorization")).toBe(false);
    expect(request.cache).toBe("no-store");
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);

it("обходит серверный кеш при повторной проверке и передаёт тип ошибки", async () => {
  const fetch = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValue(json({ error: { code: "CATALOG_UNAVAILABLE" } }, 503));
  vi.stubGlobal("fetch", fetch);

  await expect(
    fetchCatalog(selection, new AbortController().signal, true),
  ).rejects.toMatchObject({
    code: "CATALOG_UNAVAILABLE",
    status: 503,
  });
  expect(new URL(fetch.mock.calls[0][0].url).searchParams.get("refresh")).toBe(
    "1",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("отклоняет цены с дробными копейками и разрешение оформления на резерве", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      json({
        ...catalog,
        groups: [
          {
            ...catalog.groups[0],
            variants: [
              { ...catalog.groups[0].variants[0], unitPriceMinor: 100.15 },
            ],
          },
        ],
      }),
    )
    .mockResolvedValueOnce(
      json({ ...catalog, source: "reserve", canCheckout: true }),
    );
  vi.stubGlobal("fetch", fetch);

  const { signal } = new AbortController();
  await expect(fetchCatalog(selection, signal)).rejects.toMatchObject({
    code: "BAD_RESPONSE",
  });
  await expect(fetchCatalog(selection, signal)).rejects.toMatchObject({
    code: "BAD_RESPONSE",
  });
});

it("прерывает запрос без попытки обратиться к другому источнику", async () => {
  const fetchStarted = Promise.withResolvers<void>();
  const fetch = vi.fn(
    (request: Request) =>
      new Promise<Response>((_, reject) => {
        request.signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
        fetchStarted.resolve();
      }),
  );
  vi.stubGlobal("fetch", fetch);

  const abort = new AbortController();
  const assertion = expect(
    fetchCatalog(selection, abort.signal),
  ).rejects.toHaveProperty("name", "AbortError");
  await fetchStarted.promise;
  abort.abort();

  await assertion;
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("запрашивает только нужные варианты и старые идентификаторы для корзины", async () => {
  const availability = { ...metadata, products: [product] };
  const fetch = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValue(json(availability));
  vi.stubGlobal("fetch", fetch);
  const lookup = { variantIds: [product.variantId], productIds: ["old-id"] };

  await expect(
    fetchCatalogAvailability(lookup, new AbortController().signal, true),
  ).resolves.toEqual(availability);

  const [request] = fetch.mock.calls[0];
  expect(request.url).toBe(
    "https://api.example.test/api/catalog/availability?refresh=1",
  );
  expect(request.method).toBe("POST");
  expect(request.credentials).toBe("omit");
  expect(await request.json()).toEqual(lookup);
});

it.each([true, false])(
  "объединяет ответы пакетной сверки только одной версии каталога (%s)",
  async (isSameVersion) => {
    const fetch = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValueOnce(json({ ...metadata, products: [product] }))
      .mockResolvedValueOnce(
        json({
          ...metadata,
          catalogVersion: isSameVersion
            ? metadata.catalogVersion
            : `c1_${"3".repeat(64)}`,
          products: [product],
        }),
      );
    vi.stubGlobal("fetch", fetch);
    const variantIds = Array.from(
      { length: 499 },
      (_, index) => `v1_${index.toString(16).padStart(64, "0")}`,
    );

    const result = fetchCatalogAvailability(
      { variantIds, productIds: ["first", "second"] },
      new AbortController().signal,
      true,
    );

    if (isSameVersion) {
      await expect(result).resolves.toEqual({
        ...metadata,
        products: [product],
      });
    } else {
      await expect(result).rejects.toHaveProperty("code", "BAD_RESPONSE");
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    const [[first], [second]] = fetch.mock.calls;
    expect(new URL(first.url).searchParams.get("refresh")).toBe("1");
    expect(new URL(second.url).searchParams.has("refresh")).toBe(false);
    expect(await first.json()).toEqual({ variantIds, productIds: ["first"] });
    expect(await second.json()).toEqual({
      variantIds: [],
      productIds: ["second"],
    });
  },
);
