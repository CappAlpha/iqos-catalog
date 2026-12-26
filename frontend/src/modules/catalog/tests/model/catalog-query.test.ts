import { autorun } from "mobx";
import { queryClient } from "mobx-tanstack-query/preset";
import { expect, it, vi } from "vitest";

import { fetchCatalog } from "../../features/api/fetchCatalog";
import {
  catalogQuery,
  refreshCatalog,
  watchCatalog,
} from "../../features/model/catalog-query";
import type { TCatalogResult } from "../../features/model/types";

vi.mock("../../features/api/fetchCatalog", () => ({ fetchCatalog: vi.fn() }));

it("отменяет старую загрузку и публикует только общий результат принудительной проверки", async () => {
  const old = Promise.withResolvers<TCatalogResult>();
  const reserve: TCatalogResult = {
    products: [],
    categories: [],
    fetchedAt: 1,
    source: "reserve",
    canCheckout: false,
    catalogVersion: "c1_reserve",
  };
  const primary = {
    ...reserve,
    fetchedAt: 2,
    source: "primary" as const,
    canCheckout: true,
  };
  vi.mocked(fetchCatalog)
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(primary);

  const onCatalog = vi.fn();
  const stopWatching = watchCatalog(onCatalog);
  expect(fetchCatalog).not.toHaveBeenCalled();
  const stopObserving = autorun(() => void catalogQuery.isFetching);

  try {
    expect(fetchCatalog).toHaveBeenCalledExactlyOnceWith(
      expect.any(AbortSignal),
    );
    const signal = vi.mocked(fetchCatalog).mock.calls[0][0];
    const first = refreshCatalog();
    const second = refreshCatalog();
    expect(first).toBe(second);
    await expect(first).resolves.toEqual(primary);
    expect(signal.aborted).toBe(true);

    old.resolve(reserve);
    await old.promise;

    expect(fetchCatalog).toHaveBeenLastCalledWith(
      expect.any(AbortSignal),
      true,
    );
    expect(onCatalog).toHaveBeenCalledExactlyOnceWith(primary);
    expect(catalogQuery.data).toEqual(primary);
  } finally {
    old.resolve(reserve);
    stopObserving();
    stopWatching();
    queryClient.clear();
  }
});
