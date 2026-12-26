import {
  keepPreviousData,
  type QueryFunctionContext,
} from "@tanstack/query-core";
import { Query } from "mobx-tanstack-query";
import { queryClient } from "mobx-tanstack-query/preset";

import { fetchCatalog } from "../api/fetchCatalog";
import type { TCatalogPage, TCatalogPageRequest } from "./types";

const catalogKey = ["catalog"] as const;
const pageKey = (request: TCatalogPageRequest) =>
  [...catalogKey, request] as const;
type TPageContext = QueryFunctionContext<ReturnType<typeof pageKey>>;

async function loadPage(
  { queryKey: [, request], signal }: TPageContext,
  shouldRefresh = false,
) {
  const data = await fetchCatalog(request, signal, shouldRefresh);
  signal.throwIfAborted();

  if (data.pagination.page !== request.page) {
    const key = pageKey({ ...request, page: data.pagination.page });
    queryClient.setQueryData<TCatalogPage>(key, (previous) =>
      previous && previous.fetchedAt > data.fetchedAt ? previous : data,
    );
  }
  return data;
}

const options = {
  queryFn: loadPage,
  staleTime: 60_000,
  networkMode: "always",
  retry: false,
  throwOnError: false,
} as const;

export function createCatalogQuery(getRequest: () => TCatalogPageRequest) {
  const query = new Query({
    queryClient,
    ...options,
    queryKey: () => pageKey(getRequest()),
    placeholderData: keepPreviousData,
    enableOnDemand: true,
  });
  const pending = new Map<string, Promise<TCatalogPage>>();

  const refresh = () => {
    const queryKey = pageKey(getRequest());
    const key = JSON.stringify(queryKey);
    const active = pending.get(key);
    if (active) return active;

    const request = queryClient
      .cancelQueries({ queryKey, exact: true })
      .then(() =>
        queryClient.invalidateQueries({
          queryKey: catalogKey,
          refetchType: "none",
        }),
      )
      .then(() =>
        queryClient.fetchQuery({
          ...options,
          queryKey,
          staleTime: 0,
          queryFn: (context) => loadPage(context, true),
        }),
      )
      .finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };

  return { query, refresh };
}
