import type { RouteObject } from "react-router";

import { SHOW_USB_ROUTE } from "@/shared/config/platform";
import { ROUTES } from "@/shared/config/routes";

type TRouteModule = Pick<RouteObject, "loader" | "shouldRevalidate"> & {
  default: NonNullable<RouteObject["Component"]>;
};

const routeLoaders = new Map<string, () => Promise<TRouteModule>>([
  [ROUTES.CATALOG, () => import("@/modules/catalog/pages/catalogRoute")],
  [ROUTES.CART, () => import("@/modules/cart/pages/ui/cart")],
  [ROUTES.LOGIN, () => import("@/modules/auth/pages/login.page")],
  [ROUTES.REGISTER, () => import("@/modules/auth/pages/register.page")],
  [ROUTES.ACCOUNT, () => import("@/modules/auth/pages/account.page")],
  [ROUTES.BLUETOOTH, () => import("@/modules/bluetooth/pages/ui/bluetooth")],
]);

if (SHOW_USB_ROUTE) {
  routeLoaders.set(ROUTES.USB, () => import("@/modules/usb/pages/ui/usb"));
}

export const preloadRoute = (to: string): void => {
  const [path] = to.split(/[?#]/, 1);
  const loadRoute = routeLoaders.get(path);
  if (!loadRoute) return;

  void loadRoute().catch((error: unknown) => {
    console.warn(`Ошибка предзагрузки маршрута ${path}`, error);
  });
};

export const lazyRouteChildren = (): RouteObject[] =>
  Array.from(routeLoaders, ([path, loadRoute]) => ({
    path,
    lazy: async () => {
      const { default: Component, ...route } = await loadRoute();
      return { Component, ...route };
    },
  }));
