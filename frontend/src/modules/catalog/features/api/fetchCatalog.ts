import { ApiClient, ApiError } from "@/shared/api";
import { API_ORIGIN } from "@/shared/config/env";

import { CATALOG_LOOKUP_LIMIT } from "../model/constants";
import type {
  TCatalogAvailability,
  TCatalogLookup,
  TCatalogPage,
  TCatalogPageRequest,
} from "../model/types";
import { isCatalogAvailability, isCatalogPage } from "./catalog-response.util";

const client = new ApiClient(API_ORIGIN);

export async function fetchCatalog(
  { page, sort, categories }: TCatalogPageRequest,
  signal: AbortSignal,
  shouldRefresh = false,
): Promise<TCatalogPage> {
  const data = await client.catalog(
    { page, sort, cat: categories || undefined },
    signal,
    shouldRefresh,
  );
  if (!isCatalogPage(data, page)) throw new ApiError("BAD_RESPONSE", 200);

  return data;
}

function batchCatalogLookup(
  lookup: TCatalogLookup,
): [TCatalogLookup, ...TCatalogLookup[]] {
  const first: TCatalogLookup = { variantIds: [], productIds: [] };
  const batches: [TCatalogLookup, ...TCatalogLookup[]] = [first];
  let batch = first;

  for (const key of ["variantIds", "productIds"] as const) {
    for (const id of lookup[key]) {
      if (
        batch.variantIds.length + batch.productIds.length ===
        CATALOG_LOOKUP_LIMIT
      ) {
        batch = { variantIds: [], productIds: [] };
        batches.push(batch);
      }
      batch[key].push(id);
    }
  }

  return batches;
}

async function fetchAvailabilityBatch(
  lookup: TCatalogLookup,
  signal: AbortSignal,
  shouldRefresh: boolean,
): Promise<TCatalogAvailability> {
  const data = await client.catalogAvailability(lookup, signal, shouldRefresh);
  if (!isCatalogAvailability(data)) throw new ApiError("BAD_RESPONSE", 200);

  return data;
}

export async function fetchCatalogAvailability(
  lookup: TCatalogLookup,
  signal: AbortSignal,
  shouldRefresh: boolean,
): Promise<TCatalogAvailability> {
  const [first, ...rest] = batchCatalogLookup(lookup);
  let snapshot = await fetchAvailabilityBatch(first, signal, shouldRefresh);
  const products = new Map(
    snapshot.products.map((product) => [product.variantId, product]),
  );

  for (const batch of rest) {
    const next = await fetchAvailabilityBatch(batch, signal, false);
    if (next.catalogVersion !== snapshot.catalogVersion) {
      throw new ApiError("BAD_RESPONSE", 200);
    }

    snapshot = next;
    for (const product of next.products)
      products.set(product.variantId, product);
  }

  return { ...snapshot, products: [...products.values()] };
}
