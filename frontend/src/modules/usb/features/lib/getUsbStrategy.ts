import { USB_SUPPORT } from "@/shared/config/platform";

import { UNSUPPORTED_MESSAGE } from "../model/constants";
import type { IUsbStrategy } from "../model/types";

export const getUsbStrategy = async (): Promise<IUsbStrategy> => {
  const { transport } = USB_SUPPORT;

  if (import.meta.env.MODE === "capacitor" && transport === "native") {
    return new (await import("../api/androidNativeUsb")).AndroidNativeUsb();
  }

  if (transport === "web") {
    return new (await import("../api/webUsb")).WebUsb();
  }

  throw new Error(UNSUPPORTED_MESSAGE);
};
