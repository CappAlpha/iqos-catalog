import type { TDeviceSupport } from "./types";

const capacitor =
  import.meta.env.MODE === "capacitor"
    ? globalThis.window?.Capacitor
    : undefined;

export const IS_CAPACITOR = capacitor?.isNativePlatform() ?? false;
const nativePlatform = IS_CAPACITOR ? capacitor?.getPlatform?.() : undefined;

export const IS_IOS = nativePlatform === "ios";
export const IS_ANDROID = nativePlatform === "android";

const getDeviceSupport = (
  nativePlugin: string | null,
  webApiSupported: boolean,
): TDeviceSupport => {
  if (!IS_CAPACITOR) {
    return webApiSupported
      ? { transport: "web", unavailableReason: null }
      : { transport: null, unavailableReason: "web-api-unavailable" };
  }

  if (nativePlugin === null) {
    return {
      transport: null,
      unavailableReason: "native-platform-unsupported",
    };
  }

  return capacitor?.isPluginAvailable?.(nativePlugin)
    ? { transport: "native", unavailableReason: null }
    : { transport: null, unavailableReason: "native-plugin-unavailable" };
};

export const USB_SUPPORT = getDeviceSupport(
  null,
  typeof navigator !== "undefined" && !!navigator.usb,
);

export const SHOW_USB_ROUTE =
  USB_SUPPORT.unavailableReason !== "native-platform-unsupported";

export const BLUETOOTH_SUPPORT = getDeviceSupport(
  IS_ANDROID || IS_IOS ? "BluetoothLe" : null,
  typeof navigator !== "undefined" && !!navigator.bluetooth,
);
