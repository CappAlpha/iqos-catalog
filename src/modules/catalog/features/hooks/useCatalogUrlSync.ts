import { reaction } from "mobx";
import { useEffect, useLayoutEffect } from "react";
import {
  createPath,
  useHref,
  useLocation,
  useNavigation,
  useSearchParams,
} from "react-router";

import { isNavigationPending } from "@/shared/lib/navigationInstrumentation";

import {
  applyCatalogSearchParams,
  getCleanCatsParam,
} from "../lib/catalogPage";
import { catalogM } from "../model/catalogM";
import { CATALOG_DEFAULT } from "../model/constants";

export const useCatalogUrlSync = () => {
  const { state: navigationState } = useNavigation();
  const location = useLocation();
  const committedHref = useHref(location);
  const [searchParams, setSearchParams] = useSearchParams();

  useLayoutEffect(() => {
    applyCatalogSearchParams(searchParams);
  }, [searchParams]);

  useEffect(() => {
    if (navigationState !== "idle") return;

    return reaction(
      () => ({
        catsStr: catalogM.selectedCategoriesQuery,
        sort: catalogM.sort,
        page: catalogM.page,
        isSuccess: catalogM.catalogQuery.isSuccess,
        totalPages: catalogM.totalPages,
        navigationPending: isNavigationPending(),
      }),
      ({ catsStr, sort, page, isSuccess, totalPages, navigationPending }) => {
        if (
          !isSuccess ||
          navigationPending ||
          createPath(window.location) !== committedHref
        ) {
          return;
        }

        if (page > totalPages) {
          catalogM.setPage(totalPages);
          return;
        }

        const nextParams = new URLSearchParams(window.location.search);
        const currentParams = nextParams.toString();
        const updates = {
          cat: getCleanCatsParam(catsStr),
          sort: sort === CATALOG_DEFAULT.sort ? null : sort,
          page: page > CATALOG_DEFAULT.page ? String(page) : null,
        };

        for (const [key, value] of Object.entries(updates)) {
          if (nextParams.get(key) === value) continue;
          if (value === null) {
            nextParams.delete(key);
          } else {
            nextParams.set(key, value);
          }
        }

        if (nextParams.toString() !== currentParams) {
          setSearchParams(nextParams, { replace: true });
        }
      },
      { fireImmediately: true },
    );
  }, [committedHref, location.key, navigationState, setSearchParams]);
};
