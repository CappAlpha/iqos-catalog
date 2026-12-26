import { afterEach, expect, it, vi } from "vitest";

import { fetchCatalog } from "../../features/api/fetchCatalog";
import type { TCatalogResult } from "../../features/model/types";

vi.mock("@/shared/config/env", () => ({
  API_ORIGIN: "https://api.example.test",
}));

const catalog: TCatalogResult = {
  products: [
    {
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
    },
  ],
  categories: [],
  source: "local",
  canCheckout: true,
  catalogVersion: `c1_${"2".repeat(64)}`,
  fetchedAt: 12345,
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

    await expect(fetchCatalog(new AbortController().signal)).resolves.toEqual(
      snapshot,
    );

    const request = fetch.mock.calls[0][0];
    expect(request.url).toBe("https://api.example.test/api/catalog");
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
    fetchCatalog(new AbortController().signal, true),
  ).rejects.toMatchObject({
    code: "CATALOG_UNAVAILABLE",
    status: 503,
  });
  expect(fetch.mock.calls[0][0].url).toBe(
    "https://api.example.test/api/catalog?refresh=1",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("отклоняет цены с дробными копейками и разрешение оформления на резерве", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      json({
        ...catalog,
        products: [{ ...catalog.products[0], unitPriceMinor: 100.15 }],
      }),
    )
    .mockResolvedValueOnce(
      json({ ...catalog, source: "reserve", canCheckout: true }),
    );
  vi.stubGlobal("fetch", fetch);

  const { signal } = new AbortController();
  await expect(fetchCatalog(signal)).rejects.toMatchObject({
    code: "BAD_RESPONSE",
  });
  await expect(fetchCatalog(signal)).rejects.toMatchObject({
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
  const assertion = expect(fetchCatalog(abort.signal)).rejects.toHaveProperty(
    "name",
    "AbortError",
  );
  await fetchStarted.promise;
  abort.abort();

  await assertion;
  expect(fetch).toHaveBeenCalledTimes(1);
});
