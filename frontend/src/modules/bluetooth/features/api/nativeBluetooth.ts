import { BleClient } from "@capacitor-community/bluetooth-le";

import { IS_ANDROID, IS_IOS } from "@/shared/config/platform";
import { BaseConnectionStrategy } from "@/shared/lib/baseConnectionStrategy";
import { getErrorMessage } from "@/shared/lib/getErrorMessage";
import { logsM } from "@/shared/lib/logger";

import { readConnectionData } from "../lib/readConnectionData";
import { BATTERY, REQUIRED_SERVICES } from "../model/constants";
import type {
  IBluetoothConnectionResult,
  IBluetoothDeviceConfig,
  IBluetoothStrategy,
} from "../model/types";

const LOG_PREFIX = "[NativeBluetooth]";

export class NativeBluetooth
  extends BaseConnectionStrategy
  implements IBluetoothStrategy
{
  protected readonly logPrefix = LOG_PREFIX;
  protected readonly disconnectErrorMessage =
    "Ошибка при разрыве GATT-соединения";

  private deviceId: string | null = null;

  constructor() {
    super(logsM);
  }

  connect = async (
    _config: IBluetoothDeviceConfig,
    onDisconnect: () => void,
    signal?: AbortSignal,
  ): Promise<IBluetoothConnectionResult> => {
    return this.withDisconnectCallback(onDisconnect, async () => {
      const bluetoothEnabled = await BleClient.isEnabled();
      if (!bluetoothEnabled && IS_ANDROID) {
        await BleClient.requestEnable();
      } else if (!bluetoothEnabled && IS_IOS) {
        throw new Error(
          "Bluetooth выключен. Включите его в настройках устройства.",
        );
      }

      const selectedDevice = await BleClient.requestDevice({
        // Пока идут тесты, показываем все устройства.
        // TODO: перед релизом вернуть фильтр: services: _config.services.
        optionalServices: [...REQUIRED_SERVICES],
      });

      if (!this.isOperationActive()) {
        throw new DOMException("Подключение отменено.", "AbortError");
      }

      signal?.throwIfAborted();

      const { deviceId } = selectedDevice;
      logsM.success(
        `${LOG_PREFIX} Устройство выбрано: "${selectedDevice.name ?? "Без имени"}" (ID: ${deviceId})`,
      );

      this.deviceId = deviceId;
      await BleClient.connect(deviceId, () => this.notifyDisconnected());

      if (!this.isOperationActive()) {
        await this.cleanupTransport();
        throw new DOMException("Подключение отменено.", "AbortError");
      }

      signal?.throwIfAborted();

      return readConnectionData(
        deviceId,
        selectedDevice.name ?? null,
        (serviceUuid, characteristicUuid) =>
          BleClient.read(deviceId, serviceUuid, characteristicUuid),
        () => this.getBatteryLevel(),
        signal,
      );
    });
  };

  getBatteryLevel = async (): Promise<number | null> => {
    if (!this.deviceId) {
      logsM.warn(`${LOG_PREFIX} Чтение батареи отклонено: нет ID устройства.`);
      return null;
    }

    try {
      const value = await BleClient.read(
        this.deviceId,
        BATTERY.SERVICE,
        BATTERY.LEVEL,
      );
      if (value.byteLength === 0) return null;
      return value.getUint8(0);
    } catch (error) {
      logsM.warn(
        `${LOG_PREFIX} Ошибка чтения заряда: ${getErrorMessage(error, "неизвестная")}`,
      );
      return null;
    }
  };

  protected doDisconnect = async (): Promise<void> => {
    const deviceId = this.deviceId;
    if (!deviceId) return;

    await BleClient.disconnect(deviceId);
    this.deviceId = null;
  };
}
