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
  updateCatalogSearchParams,
} from "../lib/catalogPage";
import { catalogM } from "../model/catalogM";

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
        categoryIds: catalogM.selectedCategoriesQuery,
        sort: catalogM.sort,
        page:
          catalogM.catalogQuery.isSuccess &&
          !catalogM.catalogQuery.isPlaceholderData
            ? catalogM.safePage
            : catalogM.page,
        navigationPending: isNavigationPending(),
      }),
      ({ categoryIds, sort, page, navigationPending }) => {
        if (
          navigationPending ||
          createPath(window.location) !== committedHref
        ) {
          return;
        }

        const nextParams = updateCatalogSearchParams(
          window.location.search,
          categoryIds,
          sort,
          page,
        );
        if (nextParams) {
          setSearchParams(nextParams, { replace: true });
        }
      },
      { fireImmediately: true },
    );
  }, [committedHref, location.key, navigationState, setSearchParams]);
};
