import { autorun, observable } from "mobx";
import { queryClient } from "mobx-tanstack-query/preset";
import { expect, it, vi } from "vitest";

import { fetchCatalog } from "../../features/api/fetchCatalog";
import { applyCatalogSearchParams } from "../../features/lib/catalogPage";
import { createCatalogQuery } from "../../features/model/catalog-query";
import { catalogM } from "../../features/model/catalogM";
import type {
  TCatalogPage,
  TCatalogPageRequest,
} from "../../features/model/types";

vi.mock("../../features/api/fetchCatalog", () => ({ fetchCatalog: vi.fn() }));

const request: TCatalogPageRequest = {
  page: 1,
  categories: "",
  sort: "nameAsc",
};
const reserve: TCatalogPage = {
  groups: [],
  categoryFilters: [],
  pagination: { page: 1, total: 0, totalPages: 1 },
  fetchedAt: 1,
  source: "reserve",
  canCheckout: false,
  catalogVersion: "c1_reserve",
};

it("отменяет старую загрузку и объединяет повторную проверку текущей страницы", async () => {
  const old = Promise.withResolvers<TCatalogPage>();
  const primary = {
    ...reserve,
    fetchedAt: 2,
    source: "primary" as const,
    canCheckout: true,
  };
  vi.mocked(fetchCatalog)
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(primary);

  const { query, refresh } = createCatalogQuery(() => request);
  expect(fetchCatalog).not.toHaveBeenCalled();
  const stopObserving = autorun(() => void query.isFetching);

  try {
    expect(fetchCatalog).toHaveBeenCalledExactlyOnceWith(
      request,
      expect.any(AbortSignal),
      false,
    );
    const signal = vi.mocked(fetchCatalog).mock.calls[0][1];
    const first = refresh();
    const second = refresh();
    expect(first).toBe(second);
    await expect(first).resolves.toEqual(primary);
    expect(signal.aborted).toBe(true);

    old.resolve(reserve);
    await old.promise;

    expect(fetchCatalog).toHaveBeenLastCalledWith(
      request,
      expect.any(AbortSignal),
      true,
    );
    expect(query.data).toEqual(primary);
  } finally {
    old.resolve(reserve);
    stopObserving();
    query.destroy();
    queryClient.clear();
  }
});

it("запрашивает страницу с текущими фильтрами и игнорирует поздний ответ предыдущей", async () => {
  const old = Promise.withResolvers<TCatalogPage>();
  const latest = {
    ...reserve,
    fetchedAt: 2,
    pagination: { page: 2, total: 13, totalPages: 2 },
  };
  const selection = observable.box(request);
  const { query } = createCatalogQuery(() => selection.get());
  vi.mocked(fetchCatalog)
    .mockReset()
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(latest);
  const stopObserving = autorun(() => void query.data);

  try {
    const [, signal] = vi.mocked(fetchCatalog).mock.calls[0];
    const next = {
      ...request,
      page: 2,
      sort: "priceDesc" as const,
      categories: "42",
    };
    selection.set(next);

    await vi.waitFor(() => expect(query.data).toEqual(latest));
    expect(fetchCatalog).toHaveBeenLastCalledWith(
      next,
      expect.any(AbortSignal),
      false,
    );
    expect(signal.aborted).toBe(true);

    old.resolve(reserve);
    await old.promise;
    expect(query.data).toEqual(latest);
  } finally {
    old.resolve(reserve);
    stopObserving();
    query.destroy();
    queryClient.clear();
  }
});

it("начинает с параметров прямой ссылки и использует кеш для исправленного номера страницы", async () => {
  const clamped = {
    ...reserve,
    pagination: { page: 2, total: 13, totalPages: 2 },
  };
  vi.mocked(fetchCatalog).mockReset().mockResolvedValue(clamped);
  applyCatalogSearchParams(
    new URLSearchParams("page=80&sort=priceDesc&cat=42"),
  );
  const stopObserving = autorun(() => void catalogM.catalogQuery.data);

  try {
    await vi.waitFor(() => expect(catalogM.safePage).toBe(2));
    expect(fetchCatalog).toHaveBeenCalledExactlyOnceWith(
      { page: 80, sort: "priceDesc", categories: "42" },
      expect.any(AbortSignal),
      false,
    );
    applyCatalogSearchParams(
      new URLSearchParams("page=2&sort=priceDesc&cat=42"),
    );
    expect(catalogM.catalogQuery.data).toEqual(clamped);
    expect(fetchCatalog).toHaveBeenCalledTimes(1);
  } finally {
    stopObserving();
    catalogM.catalogQuery.destroy();
    queryClient.clear();
  }
});

it("повторно использует свежую страницу и обновляет её после минуты", async () => {
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const secondRequest = { ...request, page: 2 };
  const secondPage = {
    ...reserve,
    pagination: { page: 2, total: 13, totalPages: 2 },
  };
  const refreshed = { ...reserve, fetchedAt: 2 };
  const selection = observable.box(request);
  vi.mocked(fetchCatalog)
    .mockReset()
    .mockResolvedValueOnce(reserve)
    .mockResolvedValueOnce(secondPage)
    .mockResolvedValueOnce(refreshed);
  const { query } = createCatalogQuery(() => selection.get());
  const stopObserving = autorun(() => void query.data);

  try {
    await vi.waitFor(() => expect(query.data).toEqual(reserve));
    selection.set(secondRequest);
    await vi.waitFor(() => expect(query.data).toEqual(secondPage));

    now += 59_000;
    selection.set(request);
    expect(query.data).toEqual(reserve);
    expect(fetchCatalog).toHaveBeenCalledTimes(2);

    selection.set(secondRequest);
    now += 2_000;
    selection.set(request);
    await vi.waitFor(() => expect(query.data).toEqual(refreshed));
    expect(fetchCatalog).toHaveBeenCalledTimes(3);
  } finally {
    stopObserving();
    query.destroy();
    queryClient.clear();
    clock.mockRestore();
  }
});
