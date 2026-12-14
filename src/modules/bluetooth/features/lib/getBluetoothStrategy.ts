import { BLUETOOTH_SUPPORT } from "@/shared/config/platform";

import { UNSUPPORTED_MESSAGE } from "../model/constants";
import type { IBluetoothStrategy } from "../model/types";

let bleClientInitialization: Promise<void> | null = null;

const initializeBleClient = async (): Promise<void> => {
  bleClientInitialization ??= import("@capacitor-community/bluetooth-le")
    .then(({ BleClient }) =>
      BleClient.initialize({ androidNeverForLocation: true }),
    )
    .catch((error: unknown) => {
      bleClientInitialization = null;
      throw error;
    });

  await bleClientInitialization;
};

export const getBluetoothStrategy = async (): Promise<IBluetoothStrategy> => {
  const { transport } = BLUETOOTH_SUPPORT;

  if (import.meta.env.MODE === "capacitor" && transport === "native") {
    await initializeBleClient();
    return new (await import("../api/nativeBluetooth")).NativeBluetooth();
  }

  if (transport === "web") {
    return new (await import("../api/webBluetooth")).WebBluetooth();
  }

  throw new Error(UNSUPPORTED_MESSAGE);
};
