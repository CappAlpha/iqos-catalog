import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { preloadRoute } from "./routeConfig";

describe("preloadRoute", () => {
  it.each(["constructor", "toString"])(
    "ignores inherited route key %s",
    (path) => {
      expect(() => preloadRoute(path)).not.toThrow();
    },
  );
});

describe("USB route", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["android", "ios"])(
    "hides USB in the native %s app",
    async (platform) => {
      vi.stubEnv("MODE", "capacitor");
      vi.stubGlobal("window", {
        Capacitor: {
          isNativePlatform: () => true,
          getPlatform: () => platform,
          isPluginAvailable: () => true,
        },
      });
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
    "keeps the web route with WebUSB support set to %s",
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

  it("keeps web transports and the USB route when a native bridge is present in the web build", async () => {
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

  it("keeps Bluetooth unavailable when the native plugin is missing and a web API exists", async () => {
    vi.stubEnv("MODE", "capacitor");
    vi.stubGlobal("window", {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        isPluginAvailable: () => false,
      },
    });
    vi.stubGlobal("navigator", { bluetooth: {} });

    const { BLUETOOTH_SUPPORT } = await import("@/shared/config/platform");

    expect(BLUETOOTH_SUPPORT).toEqual({
      transport: null,
      unavailableReason: "native-plugin-unavailable",
    });
  });
});
