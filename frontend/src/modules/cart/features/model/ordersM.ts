import type { QueryClient } from "@tanstack/query-core";
import { makeAutoObservable, observableRef, runInAction } from "mobx";

import { safeApiError } from "@/shared/api";

import type { TFetchOrders } from "../api/fetchOrders";
import type { TOrder } from "./types";

const PAGE_SIZE = 10;
const STALE_TIME_MS = 30_000;

type TOrdersState =
  | { status: "idle" | "loading" | "denied" }
  | { status: "ready"; items: TOrder[] }
  | { status: "error"; message: string };

export class OrdersModel {
  ownerId: string | null = null;
  state: TOrdersState = { status: "idle" };
  page = 1;
  totalPages = 0;
  recentOrderId: string | null = null;

  readonly #origin: string | null;
  readonly #fetchOrders: TFetchOrders;
  readonly #client: QueryClient;
  #views = 0;
  #request: symbol | undefined;

  constructor(
    origin: string | null,
    fetchOrders: TFetchOrders,
    client: QueryClient,
  ) {
    this.#origin = origin;
    this.#fetchOrders = fetchOrders;
    this.#client = client;

    makeAutoObservable(this, { state: observableRef }, { autoBind: true });
  }

  get #queryKey() {
    return ["orders", this.#origin, this.ownerId] as const;
  }

  setOwner(ownerId: string | null) {
    if (ownerId === this.ownerId) return;

    this.clearCache();
    this.ownerId = ownerId;
    this.state = { status: "idle" };
    this.page = 1;
    this.totalPages = 0;
    this.recentOrderId = null;
    if (this.#views > 0) void this.loadPage(1);
  }

  open() {
    this.#views += 1;
    if (this.#views === 1 && this.state.status !== "loading")
      void this.loadPage(this.page);

    return () => {
      this.#views -= 1;
      if (this.#views === 0)
        runInAction(() => {
          this.recentOrderId = null;
        });
    };
  }

  setPage = (page: number) => {
    if (
      Number.isInteger(page) &&
      page >= 1 &&
      page <= this.totalPages &&
      page !== this.page
    ) {
      this.recentOrderId = null;
      void this.loadPage(page);
    }
  };

  retry = () => {
    if (this.state.status === "error") void this.loadPage(this.page);
  };

  orderCreated(id: string) {
    if (!this.ownerId || this.state.status === "denied") return;

    this.cancelRequest();
    void this.#client.invalidateQueries({
      queryKey: this.#queryKey,
      refetchType: "none",
    });
    this.recentOrderId = this.#views > 0 ? id : null;
    this.page = 1;
    this.state = { status: "idle" };
    if (this.#views > 0) void this.loadPage(1);
  }

  private cancelRequest() {
    this.#request = undefined;
    void this.#client.cancelQueries({ queryKey: this.#queryKey });
  }

  private clearCache() {
    this.cancelRequest();
    this.#client.removeQueries({ queryKey: this.#queryKey });
  }

  private async loadPage(page: number, canCorrectPage = true): Promise<void> {
    const { ownerId } = this;
    if (!ownerId || !this.#origin || this.state.status === "denied") return;

    if (this.#request) this.cancelRequest();
    const request = Symbol();
    this.#request = request;
    this.page = page;
    this.state = { status: "loading" };

    try {
      const { items, pagination } = await this.#client.fetchQuery({
        queryKey: [...this.#queryKey, page, PAGE_SIZE],
        queryFn: ({ signal }) =>
          this.#fetchOrders(ownerId, page, PAGE_SIZE, signal),
        staleTime: STALE_TIME_MS,
        networkMode: "always",
        retry: false,
      });
      if (this.#request !== request) return;

      const lastPage = Math.max(1, pagination.totalPages);
      if (page > lastPage && canCorrectPage) {
        await this.loadPage(lastPage, false);
        return;
      }

      runInAction(() => {
        this.totalPages = pagination.totalPages;
        this.page = Math.min(page, lastPage);
        this.state =
          page <= lastPage
            ? { status: "ready", items }
            : { status: "error", message: "Количество страниц изменилось." };
      });
    } catch (error) {
      if (this.#request !== request) return;

      const failure = safeApiError(error);
      runInAction(() => {
        if (failure.code === "PERMISSION_DENIED") {
          this.clearCache();
          this.totalPages = 0;
          this.recentOrderId = null;
          this.state = { status: "denied" };
        } else {
          this.state = {
            status: "error",
            message:
              failure.code === "OFFLINE"
                ? "Нет подключения к интернету."
                : "Не удалось загрузить заказы.",
          };
        }
      });
    } finally {
      if (this.#request === request) this.#request = undefined;
    }
  }
}
