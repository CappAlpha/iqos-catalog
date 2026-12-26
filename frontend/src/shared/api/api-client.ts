import axios from "axios";

import { ApiError, apiError } from "./api-error";
import { parseApiOrigin } from "./api-origin.util";

type TWebAuthAction = "login" | "register" | "refresh" | "logout";
type TApiPath =
  | `/api/auth/${TWebAuthAction | "me" | "logout-all"}`
  | "/api/catalog"
  | "/api/catalog/availability"
  | "/api/orders";

const fetchApiResponse: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (response.status !== 204 || response.body === null) return response;

  // Firefox can expose an empty stream for a 204, which Axios cannot wrap in a new 204 Response.
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};

const createClient = (withCredentials: boolean) =>
  axios.create({
    adapter: "fetch",
    env: { fetch: fetchApiResponse },
    fetchOptions: { redirect: "error", cache: "no-store" },
    timeout: 12_000,
    maxContentLength: 4 * 1024 * 1024,
    validateStatus: () => true,
    withXSRFToken: false,
    withCredentials,
  });

export class ApiClient {
  private readonly origin: string | null;
  private readonly web = createClient(true);
  private readonly withoutCookies = createClient(false);

  constructor(origin: string | null) {
    this.origin = parseApiOrigin(origin ?? undefined);
  }

  catalog(
    params: { page: number; sort: string; cat: string | undefined },
    signal: AbortSignal,
    shouldRefresh: boolean,
  ): Promise<unknown> {
    return this.request(
      this.withoutCookies,
      "/api/catalog",
      {
        method: "GET",
        params: { ...params, refresh: shouldRefresh ? "1" : undefined },
        signal,
        timeout: 30_000,
      },
      200,
    );
  }

  catalogAvailability(
    data: object,
    signal: AbortSignal,
    shouldRefresh: boolean,
  ): Promise<unknown> {
    return this.request(
      this.withoutCookies,
      "/api/catalog/availability",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        params: { refresh: shouldRefresh ? "1" : undefined },
        signal,
        data,
        timeout: 30_000,
      },
      200,
    );
  }

  webAuth(action: TWebAuthAction, data: object): Promise<unknown> {
    return this.request(
      this.web,
      `/api/auth/${action}`,
      {
        method: "POST",
        data,
        headers: { "Content-Type": "application/json", "X-Catalog-CSRF": "1" },
      },
      action === "logout" ? 204 : action === "register" ? 201 : 200,
    );
  }

  me(token: string, signal: AbortSignal): Promise<unknown> {
    return this.request(
      this.withoutCookies,
      "/api/auth/me",
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal,
      },
      200,
    );
  }

  createOrder(
    token: string,
    data: object,
    signal: AbortSignal,
  ): Promise<unknown> {
    return this.request(
      this.withoutCookies,
      "/api/orders",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        data,
        signal,
        timeout: 45_000,
      },
      200,
      201,
    );
  }

  orders(
    token: string,
    page: number,
    limit: number,
    signal: AbortSignal,
  ): Promise<unknown> {
    return this.request(
      this.withoutCookies,
      "/api/orders",
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        params: { page, limit },
        signal,
      },
      200,
    );
  }

  logoutAll(token: string): Promise<unknown> {
    return this.request(
      this.withoutCookies,
      "/api/auth/logout-all",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        data: {},
      },
      204,
    );
  }

  private async request(
    client: ReturnType<typeof createClient>,
    url: TApiPath,
    options: Parameters<typeof client.request>[0],
    ...expectedStatuses: number[]
  ): Promise<unknown> {
    if (!this.origin) throw new ApiError("UNAVAILABLE");

    let response: { status: number; data: unknown };
    try {
      response = await client.request<unknown>({
        ...options,
        url: this.origin + url,
      });
    } catch {
      if (options?.signal?.aborted)
        throw new DOMException("Aborted", "AbortError");
      // Axios errors retain the request body and headers.
      throw new ApiError("NETWORK_UNCERTAIN");
    }

    if (!expectedStatuses.includes(response.status))
      throw apiError(response.status, response.data);
    return response.data;
  }
}
