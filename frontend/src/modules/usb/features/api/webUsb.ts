import { BaseConnectionStrategy } from "@/shared/lib/baseConnectionStrategy";
import { logsM } from "@/shared/lib/logger";
import { normalizeBatteryLevel } from "@/shared/lib/normalizeBatteryLevel";

import {
  DEFAULT_CONFIGURATION,
  DEFAULT_INTERFACE,
  CUSTOM_BATTERY_REQUEST,
  BATTERY_RESPONSE_LENGTH,
} from "../model/constants";
import type {
  IUsbConnectionResult,
  IUsbDeviceConfig,
  IUsbStrategy,
} from "../model/types";

const LOG_PREFIX = "[WebUSB]";

export class WebUsb extends BaseConnectionStrategy implements IUsbStrategy {
  protected readonly logPrefix = LOG_PREFIX;
  protected readonly disconnectErrorMessage = "Ошибка при отключении USB";

  private device: USBDevice | null = null;
  private isInterfaceClaimed = false;
  private batteryAvailable = false;

  constructor() {
    super(logsM);
  }

  connect = async (
    _config: IUsbDeviceConfig,
    onDisconnect: () => void,
  ): Promise<IUsbConnectionResult> => {
    return this.withDisconnectCallback(onDisconnect, async () => {
      const device = await navigator.usb.requestDevice({
        // TODO: вернуть фильтр по VID/PID перед релизом. Для тестов доступны все устройства.
        filters: [],
      });

      logsM.success(
        `${LOG_PREFIX} Устройство выбрано: "${device.productName ?? "Без имени"}" (VID=${device.vendorId}, PID=${device.productId}).`,
      );

      if (!this.isOperationActive()) {
        throw new DOMException("Подключение отменено.", "AbortError");
      }

      this.device = device;
      await this.openAndConfigureDevice(device);

      if (!this.isOperationActive()) {
        await this.cleanupTransport();
        throw new DOMException("Подключение отменено.", "AbortError");
      }

      navigator.usb.addEventListener("disconnect", this.handleDisconnect);

      const batteryLevel = await this.getBatteryLevel();

      return {
        device: {
          manufacturerName: device.manufacturerName,
          productName: device.productName,
          vendorId: device.vendorId,
          productId: device.productId,
          configuration: device.configuration,
        },
        batteryAvailable: this.batteryAvailable,
        batteryLevel,
      };
    });
  };

  getBatteryLevel = async (): Promise<number | null> => {
    this.batteryAvailable = false;
    if (!this.device || !this.isInterfaceClaimed) return null;

    try {
      const result = await this.device.controlTransferIn(
        CUSTOM_BATTERY_REQUEST,
        BATTERY_RESPONSE_LENGTH,
      );
      if (result.status !== "ok") return null;

      const { data } = result;
      if (!data || data.byteLength === 0) return null;

      const level = normalizeBatteryLevel(data.getUint8(0));
      if (level === null) {
        logsM.warn(`${LOG_PREFIX} Получено некорректное значение заряда.`);
        return null;
      }

      this.batteryAvailable = true;
      logsM.success(`${LOG_PREFIX} Заряд батареи: ${level}%.`);
      return level;
    } catch (error) {
      logsM.error(`${LOG_PREFIX} Ошибка при чтении заряда устройства.`, error);
      return null;
    }
  };

  private readonly openAndConfigureDevice = async (device: USBDevice) => {
    await device.open();
    if (device.configuration?.configurationValue !== DEFAULT_CONFIGURATION) {
      await device.selectConfiguration(DEFAULT_CONFIGURATION);
    }

    try {
      await device.claimInterface(DEFAULT_INTERFACE);
      this.isInterfaceClaimed = true;
      logsM.success(
        `${LOG_PREFIX} USB-интерфейс захвачен: ${DEFAULT_INTERFACE}.`,
      );
    } catch {
      this.isInterfaceClaimed = false;
      logsM.warn(
        `${LOG_PREFIX} Интерфейс занят ОС или заблокирован браузером. Продолжаем в режиме чтения метаданных.`,
      );
    }
  };

  private readonly handleDisconnect = (event: USBConnectionEvent) => {
    if (this.device && event.device === this.device) {
      this.notifyDisconnected();
    }
  };

  protected override readonly beforeDisconnect = () => {
    navigator.usb.removeEventListener("disconnect", this.handleDisconnect);
  };

  protected override readonly doDisconnect = async () => {
    const deviceToClose = this.device;
    this.device = null;
    this.isInterfaceClaimed = false;
    this.batteryAvailable = false;
    if (!deviceToClose) return;

    await deviceToClose.close().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("disconnected") || message.includes("NotFound")) {
        return;
      }

      logsM.error(`${LOG_PREFIX} Ошибка при закрытии USB-устройства.`, error);
    });
  };
}
