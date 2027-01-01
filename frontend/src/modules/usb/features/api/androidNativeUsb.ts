import type { PluginListenerHandle } from "@capacitor/core";
import { UsbSerial } from "@leeskies/capacitor-usb-serial";

import { BaseConnectionStrategy } from "@/shared/lib/baseConnectionStrategy";
import { logsM } from "@/shared/lib/logger";

import type {
  IUsbConnectionResult,
  IUsbDeviceConfig,
  IUsbStrategy,
} from "../model/types";

const LOG_PREFIX = "[NativeUSB]";

/**
 * USB-стратегия для Android через `@leeskies/capacitor-usb-serial`.
 *
 * Ищет устройство по `vendorId/productId`, запрашивает permission при
 * необходимости и открывает native USB-порт.
 */
export class AndroidNativeUsb
  extends BaseConnectionStrategy
  implements IUsbStrategy
{
  protected readonly logPrefix = LOG_PREFIX;
  protected readonly disconnectErrorMessage = "Ошибка при отключении USB";

  /** Создаёт стратегию native USB с общим logger приложения. */
  constructor() {
    super(logsM);
  }

  private activePortKey: string | null = null;
  private activeDeviceId: string | null = null;
  private detachListener: PluginListenerHandle | null = null;

  /**
   * Ищет и открывает подходящее Android USB-устройство.
   *
   * @param config идентификаторы производителя и продукта;
   * @param onDisconnect callback системного отключения, если транспорт его предоставляет;
   * @returns метаданные открытого USB-порта;
   * @throws если устройство не найдено, permission отклонён или порт не открылся;
   */
  connect = async (
    config: IUsbDeviceConfig,
    onDisconnect: () => void,
  ): Promise<IUsbConnectionResult> => {
    const { vendorId, productId } = config;

    return this.withDisconnectCallback(onDisconnect, async () => {
      const { devices } = await UsbSerial.listDevices();

      const targetDevice = devices.find(
        (d) => d.vendorId === vendorId && d.productId === productId,
      );

      if (!targetDevice) {
        throw new Error("USB-устройство не найдено.");
      }

      logsM.success(
        `${LOG_PREFIX} Устройство найдено: "${targetDevice.deviceName ?? "Без имени"}" (ID: ${targetDevice.deviceId}).`,
      );

      if (!targetDevice.hasPermission) {
        const { granted } = await UsbSerial.requestPermission({
          deviceId: targetDevice.deviceId,
        });
        if (!granted) throw new Error("Доступ к USB-устройству отклонён.");
        logsM.success(`${LOG_PREFIX} Доступ к USB-устройству получен.`);
      }

      const connection = await UsbSerial.open({
        deviceId: targetDevice.deviceId,
      });

      if (!this.isOperationActive()) {
        await UsbSerial.close({ portId: connection.portId }).catch(() => {});
        throw new DOMException("Подключение отменено.", "AbortError");
      }

      this.activePortKey = connection.portId;
      this.activeDeviceId = targetDevice.deviceId;
      logsM.success(`${LOG_PREFIX} USB-порт открыт: ${connection.portId}.`);
      const detachListener = await UsbSerial.addListener(
        "detached",
        this.handleDetached,
      );
      if (!this.isOperationActive()) {
        try {
          await detachListener.remove();
        } catch (error) {
          logsM.error(`${LOG_PREFIX} Ошибка при снятии USB-слушателя.`, error);
        }
        throw new DOMException("Подключение отменено.", "AbortError");
      }
      this.detachListener = detachListener;

      return {
        device: {
          vendorId,
          productId,
          productName: targetDevice.deviceName ?? "USB устройство",
          manufacturerName: "Generic USB Device",
        },
        batteryAvailable: false,
        batteryLevel: null,
      };
    });
  };

  /**
   * Возвращает уровень батареи native USB-устройства.
   *
   * Текущий native USB-плагин не предоставляет чтение батареи, поэтому метод
   * сохраняет единый контракт стратегии и возвращает `null`.
   *
   * @returns всегда `null`, если native USB battery API недоступен;
   */
  getBatteryLevel = (): Promise<number | null> => {
    return Promise.resolve(null);
  };

  protected override readonly doDisconnect = async () => {
    const portKeyToClose = this.activePortKey;
    this.activePortKey = null;
    this.activeDeviceId = null;

    if (portKeyToClose) {
      await UsbSerial.close({ portId: portKeyToClose });
    }
  };

  /** Снимает native USB listener перед закрытием порта. */
  protected override readonly beforeDisconnect = async () => {
    const listener = this.detachListener;
    this.detachListener = null;
    await listener?.remove();
  };

  /** Передаёт detach только для текущего устройства в общий lifecycle. */
  private readonly handleDetached = (event: { deviceId: string }) => {
    if (event.deviceId === this.activeDeviceId) {
      this.notifyDisconnected();
    }
  };
}
