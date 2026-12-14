import type { RouteObject } from "react-router";

import { SHOW_USB_ROUTE } from "@/shared/config/platform";
import { ROUTES } from "@/shared/config/routes";

const routeLoaders = {
  [ROUTES.CATALOG]: () => import("@/modules/catalog/pages/catalogRoute"),
  [ROUTES.CART]: () => import("@/modules/cart/pages/ui/cart"),
  [ROUTES.BLUETOOTH]: () => import("@/modules/bluetooth/pages/ui/bluetooth"),
  [ROUTES.USB]: SHOW_USB_ROUTE
    ? () => import("@/modules/usb/pages/ui/usb")
    : undefined,
} as const;

type TRoutePath = (typeof ROUTES)[keyof typeof ROUTES];

export const preloadRoute = (to: string): void => {
  const cleanPath = to.split(/[?#]/, 1)[0] as TRoutePath;
  if (!Object.hasOwn(routeLoaders, cleanPath)) return;

  const loader = routeLoaders[cleanPath];
  if (loader) {
    void loader().catch((error: unknown) => {
      console.warn(`Ошибка предзагрузки маршрута ${cleanPath}`, error);
    });
  }
};

export const lazyRouteChildren = (): RouteObject[] =>
  Object.entries(routeLoaders).flatMap(([path, loader]) => {
    if (!loader) return [];

    return [
      {
        path,
        lazy: async () => {
          const { default: Component, ...route } = await loader();
          return { Component, ...route };
        },
      },
    ];
  });
