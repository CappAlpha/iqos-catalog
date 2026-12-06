import type { TDeviceSupport } from "./types";

const cap = globalThis.window?.Capacitor;

export const IS_CAPACITOR = !!cap && cap.isNativePlatform();
export const IS_IOS = IS_CAPACITOR && cap?.getPlatform?.() === "ios";
export const IS_ANDROID = IS_CAPACITOR && cap?.getPlatform?.() === "android";

const getDeviceSupport = (
  nativePlugin: string | null,
  webApiSupported: boolean,
): TDeviceSupport => {
  if (IS_CAPACITOR) {
    if (nativePlugin === null) {
      return {
        transport: null,
        unavailableReason: "native-platform-unsupported",
      };
    }

    return cap?.isPluginAvailable?.(nativePlugin)
      ? { transport: "native", unavailableReason: null }
      : { transport: null, unavailableReason: "native-plugin-unavailable" };
  }

  return webApiSupported
    ? { transport: "web", unavailableReason: null }
    : { transport: null, unavailableReason: "web-api-unavailable" };
};

export const USB_SUPPORT = getDeviceSupport(
  null,
  typeof navigator !== "undefined" && !!navigator.usb,
);

export const SHOW_USB =
  USB_SUPPORT.unavailableReason !== "native-platform-unsupported";

export const BLUETOOTH_SUPPORT = getDeviceSupport(
  IS_ANDROID || IS_IOS ? "BluetoothLe" : null,
  typeof navigator !== "undefined" && !!navigator.bluetooth,
);
