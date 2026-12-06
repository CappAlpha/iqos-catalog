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
    vi.unstubAllGlobals();
  });

  it.each(["android", "ios"])(
    "hides USB in the native %s app",
    async (platform) => {
      vi.stubGlobal("window", {
        Capacitor: {
          isNativePlatform: () => true,
          getPlatform: () => platform,
          isPluginAvailable: () => true,
        },
      });
      vi.stubGlobal("navigator", { usb: {} });

      const { lazyRouteChildren } = await import("./routeConfig");
      const { BLUETOOTH_SUPPORT, SHOW_USB, USB_SUPPORT } =
        await import("@/shared/config/platform");

      expect(SHOW_USB).toBe(false);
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
      const { SHOW_USB, USB_SUPPORT } =
        await import("@/shared/config/platform");

      expect(SHOW_USB).toBe(true);
      expect(USB_SUPPORT.transport).toBe(supportsUsb ? "web" : null);
      expect(lazyRouteChildren().map(({ path }) => path)).toContain("/usb");
    },
  );
});
