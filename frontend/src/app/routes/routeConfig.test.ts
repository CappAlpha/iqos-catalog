import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, matchRoutes, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthContext, createAuthModel } from "@/modules/auth";
import { TransitionNavLink } from "@/shared/ui/TransitionNavLink";

import { lazyRouteChildren, preloadRoute } from "./routeConfig";

vi.mock("@/modules/catalog/pages/catalogRoute", () => ({
  default: () => null,
  loader: () => null,
  shouldRevalidate: () => false,
}));

vi.mock("@/shared/ui/TransitionNavLink", async (importOriginal) => {
  const original = await importOriginal<{
    TransitionNavLink: typeof TransitionNavLink;
  }>();
  return { ...original, TransitionNavLink: vi.fn(original.TransitionNavLink) };
});

it.each(["/iqos-catalog/", "/"])(
  "возвращается из кабинета в каталог одним шагом после регистрации с базой %s",
  async (basename) => {
    const router = createMemoryRouter(lazyRouteChildren(), {
      basename,
      initialEntries: [basename],
    });
    const auth = createAuthModel(null, false, false);
    const link = vi.mocked(TransitionNavLink);
    link.mockClear();

    try {
      await router.navigate("/login");
      expect(router.state.errors).toBeNull();
      renderToStaticMarkup(
        createElement(
          AuthContext,
          { value: auth },
          createElement(RouterProvider, { router }),
        ),
      );

      const alternate = link.mock.lastCall?.[0];
      if (typeof alternate?.to !== "string")
        throw new Error("Отсутствует ссылка на регистрацию");
      expect(alternate.to).toBe("/register?returnTo=%2Faccount");
      await router.navigate(alternate.to, {
        replace: alternate.replace === true,
      });
      await router.navigate("/account", { replace: true });
      await router.navigate(-1);

      await vi.waitFor(() =>
        expect(router.state.location.pathname).toBe(basename),
      );
    } finally {
      router.dispose();
    }
  },
);

const stubNativePlatform = (
  platform: "android" | "ios",
  isPluginAvailable = true,
) => {
  vi.stubEnv("MODE", "capacitor");
  vi.stubGlobal("window", {
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => platform,
      isPluginAvailable: () => isPluginAvailable,
    },
  });
};

it.each(["login", "register", "account"])(
  "сопоставляет прямой маршрут /%s в Web и APK",
  (path) => {
    const routes = lazyRouteChildren();
    expect(
      matchRoutes(routes, `/iqos-catalog/${path}`, "/iqos-catalog/")?.at(-1)
        ?.route.lazy,
    ).toBeTypeOf("function");
    expect(matchRoutes(routes, `/${path}`, "/")?.at(-1)?.route.lazy).toBeTypeOf(
      "function",
    );
  },
);

it("передаёт компонент и настройки загрузки каталога в роутер", async () => {
  const catalogRoute = lazyRouteChildren().find(({ path }) => path === "/");
  const lazy = catalogRoute?.lazy;
  if (typeof lazy !== "function") {
    throw new Error("У каталога отсутствует ленивая загрузка");
  }

  const {
    default: Component,
    loader,
    shouldRevalidate,
  } = await import("@/modules/catalog/pages/catalogRoute");

  await expect(lazy()).resolves.toEqual({
    Component,
    loader,
    shouldRevalidate,
  });
});

describe("preloadRoute", () => {
  it.each(["constructor", "toString"])(
    "игнорирует ключ прототипа %s",
    (path) => {
      expect(() => preloadRoute(path)).not.toThrow();
    },
  );

  it("предзагружает маршрут, даже если в ссылке есть параметры и якорь", async () => {
    const loadCartModule = vi.fn(() => ({ default: () => null }));
    vi.doMock("@/modules/cart/pages/ui/cart", loadCartModule);

    try {
      preloadRoute("/cart?source=catalog#history");
      await vi.dynamicImportSettled();

      expect(loadCartModule).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock("@/modules/cart/pages/ui/cart");
    }
  });
});

describe("Доступность маршрутов и транспорта", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["android", "ios"] as const)(
    "скрывает USB в приложении на %s",
    async (platform) => {
      stubNativePlatform(platform);
      vi.stubGlobal("navigator", { usb: {} });

      const { lazyRouteChildren } = await import("./routeConfig");
      const { BLUETOOTH_SUPPORT, SHOW_USB_ROUTE, USB_SUPPORT } =
        await import("@/shared/config/platform");

      expect(SHOW_USB_ROUTE).toBe(false);
      expect(USB_SUPPORT.transport).toBeNull();
      expect(lazyRouteChildren().map(({ path }) => path)).not.toContain("/usb");
      expect(BLUETOOTH_SUPPORT.transport).toBe("native");
    },
  );

  it.each([true, false])(
    "оставляет маршрут USB в браузере при поддержке WebUSB = %s",
    async (supportsUsb) => {
      vi.stubGlobal("window", undefined);
      vi.stubGlobal("navigator", supportsUsb ? { usb: {} } : {});

      const { lazyRouteChildren } = await import("./routeConfig");
      const { SHOW_USB_ROUTE, USB_SUPPORT } =
        await import("@/shared/config/platform");

      expect(SHOW_USB_ROUTE).toBe(true);
      expect(USB_SUPPORT.transport).toBe(supportsUsb ? "web" : null);
      expect(lazyRouteChildren().map(({ path }) => path)).toContain("/usb");
    },
  );

  it("использует веб-транспорт и оставляет маршрут USB при наличии нативного моста в веб-сборке", async () => {
    vi.stubEnv("MODE", "production");
    const isNativePlatform = vi.fn(() => true);
    vi.stubGlobal("window", { Capacitor: { isNativePlatform } });
    vi.stubGlobal("navigator", { usb: {}, bluetooth: {} });

    const { lazyRouteChildren } = await import("./routeConfig");
    const { BLUETOOTH_SUPPORT, USB_SUPPORT } =
      await import("@/shared/config/platform");

    expect(isNativePlatform).not.toHaveBeenCalled();
    expect(USB_SUPPORT.transport).toBe("web");
    expect(BLUETOOTH_SUPPORT.transport).toBe("web");
    expect(lazyRouteChildren().map(({ path }) => path)).toContain("/usb");
  });

  it("считает Bluetooth недоступным в приложении без нативного плагина при наличии Web Bluetooth", async () => {
    stubNativePlatform("android", false);
    vi.stubGlobal("navigator", { bluetooth: {} });

    const { BLUETOOTH_SUPPORT } = await import("@/shared/config/platform");

    expect(BLUETOOTH_SUPPORT).toEqual({
      transport: null,
      unavailableReason: "native-plugin-unavailable",
    });
  });
});
