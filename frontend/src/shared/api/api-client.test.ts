import { afterEach, expect, it, vi } from "vitest";

import { ApiClient } from "./api-client";
import { parseApiOrigin } from "./api-origin.util";

afterEach(() => vi.unstubAllGlobals());

it.each([
  "http://api.example.test",
  "https://login@api.example.test",
  "https://api.example.test/api",
  "https://api.example.test/?url=https://other.example.test",
  "https://api.example.test#path",
  "https://api.example.test\\@other.example.test",
])("отклоняет адрес API %s до отправки секретов", async (url) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);

  expect(parseApiOrigin(url)).toBeNull();
  await expect(
    new ApiClient(url).logoutAll("test-access"),
  ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  expect(fetch).not.toHaveBeenCalled();
});

it("посылает cookie и Bearer отдельными запросами на один HTTPS origin", async () => {
  const fetch = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  const client = new ApiClient("https://api.example.test/");

  await client.webAuth("login", {
    username: "test",
    password: "example password",
  });
  await client.me("test-access", new AbortController().signal);

  const [[login], [me]] = fetch.mock.calls;
  expect(login.url).toBe("https://api.example.test/api/auth/login");
  expect(login.credentials).toBe("include");
  expect(login.headers.get("content-type")).toContain("application/json");
  expect(login.headers.get("x-catalog-csrf")).toBe("1");
  expect(login.headers.has("authorization")).toBe(false);
  expect(me.url).toBe("https://api.example.test/api/auth/me");
  expect(me.credentials).toBe("omit");
  expect(me.headers.get("authorization")).toBe("Bearer test-access");
  expect(me.headers.has("x-catalog-csrf")).toBe(false);
  expect([login.redirect, me.redirect]).toEqual(["error", "error"]);
  expect([login.cache, me.cache]).toEqual(["no-store", "no-store"]);
});

it("оставляет в ошибке только разрешённый код и статус", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "INVALID_CREDENTIALS",
            message: "private-server-message",
          },
        }),
        { status: 401 },
      ),
    ),
  );
  const client = new ApiClient("https://api.example.test");
  const result = await client
    .webAuth("login", { password: "private-password" })
    .catch((error: unknown) => error);

  expect(result).toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });
  expect(JSON.stringify(result)).not.toMatch(
    /private-|config|request|response/u,
  );
});

it("подтверждает выход при пустом потоке в ответе 204", async () => {
  const response = () => {
    const empty = new Response(null, { status: 204 });
    const body = new ReadableStream({
      start(controller) {
        controller.close();
      },
    });
    Object.defineProperty(empty, "body", { value: body });
    return empty;
  };
  vi.stubGlobal("fetch", vi.fn().mockImplementation(response));
  const client = new ApiClient("https://api.example.test");

  await expect(client.webAuth("logout", {})).resolves.toBe("");
  await expect(client.logoutAll("test-access")).resolves.toBe("");
});

it.each([200, 201])(
  "принимает ответ заказа %i и отправляет только Bearer и тело покупки",
  async (status) => {
    const fetch = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValue(new Response('{"id":"order"}', { status }));
    vi.stubGlobal("fetch", fetch);
    const client = new ApiClient("https://api.example.test");
    const body = {
      requestId: "attempt",
      catalogVersion: "catalog",
      items: [{ variantId: "variant", quantity: 2 }],
    };

    await expect(
      client.createOrder("test-access", body, new AbortController().signal),
    ).resolves.toEqual({ id: "order" });

    const [[request]] = fetch.mock.calls;
    expect(request.url).toBe("https://api.example.test/api/orders");
    expect(request.method).toBe("POST");
    expect(request.headers.get("authorization")).toBe("Bearer test-access");
    expect(request.credentials).toBe("omit");
    await expect(request.json()).resolves.toEqual(body);
  },
);
