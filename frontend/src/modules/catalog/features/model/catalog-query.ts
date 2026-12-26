import { Query } from "mobx-tanstack-query";
import { queryClient } from "mobx-tanstack-query/preset";

import { fetchCatalog } from "../api/fetchCatalog";
import type { TCatalogResult } from "./types";

const queryKey = ["catalog"] as const;
const options = {
  queryKey,
  queryFn: ({ signal }: { signal: AbortSignal }) => fetchCatalog(signal),
  staleTime: 5 * 60 * 1000,
  networkMode: "always",
  retry: false,
  throwOnError: false,
} as const;

export const catalogQuery = new Query({
  queryClient,
  ...options,
  enableOnDemand: true,
});

let pendingRefresh: Promise<TCatalogResult> | undefined;

export function refreshCatalog(): Promise<TCatalogResult> {
  pendingRefresh ??= queryClient
    .cancelQueries({ queryKey, exact: true })
    .then(() =>
      queryClient.fetchQuery({
        ...options,
        staleTime: 0,
        queryFn: ({ signal }) => fetchCatalog(signal, true),
      }),
    )
    .finally(() => {
      pendingRefresh = undefined;
    });

  return pendingRefresh;
}

export function watchCatalog(onCatalog: (catalog: TCatalogResult) => void) {
  const cache = queryClient.getQueryCache();
  const unsubscribe = cache.subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return;
    if (event.query !== cache.find({ queryKey, exact: true })) return;

    const catalog = queryClient.getQueryData<TCatalogResult>(queryKey);
    if (catalog) onCatalog(catalog);
  });

  const cached = queryClient.getQueryData<TCatalogResult>(queryKey);
  if (cached) onCatalog(cached);

  return unsubscribe;
}
