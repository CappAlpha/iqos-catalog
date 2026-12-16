import { actionPromiseWithTimeout } from "@/shared/lib/actionPromiseWithTimeout";
import { BaseConnectionStrategy } from "@/shared/lib/baseConnectionStrategy";
import { getErrorMessage } from "@/shared/lib/getErrorMessage";
import { logsM } from "@/shared/lib/logger";

import { readConnectionData } from "../lib/readConnectionData";
import { getEmptyDeviceInfo } from "../lib/readDeviceInfo";
import { BATTERY, REQUIRED_SERVICES } from "../model/constants";
import type {
  IBluetoothConnectionResult,
  IBluetoothDeviceConfig,
  IBluetoothStrategy,
} from "../model/types";

const LOG_PREFIX = "[WebBluetooth]";
const GATT_CONNECT_TIMEOUT = 10_000;
const GATT_DISCONNECT_EVENT = "gattserverdisconnected";

async function readGattCharacteristic(
  gatt: BluetoothRemoteGATTServer,
  serviceUuid: string,
  characteristicUuid: string,
): Promise<DataView> {
  const service = await gatt.getPrimaryService(serviceUuid);
  const characteristic = await service.getCharacteristic(characteristicUuid);
  return await characteristic.readValue();
}

export class WebBluetooth
  extends BaseConnectionStrategy
  implements IBluetoothStrategy
{
  protected readonly logPrefix = LOG_PREFIX;
  protected readonly disconnectErrorMessage =
    "Ошибка при разрыве GATT-соединения";

  private device: BluetoothDevice | null = null;

  constructor() {
    super(logsM);
  }

  connect = async (
    _config: IBluetoothDeviceConfig,
    onDisconnect: () => void,
    signal?: AbortSignal,
  ): Promise<IBluetoothConnectionResult> => {
    return this.withDisconnectCallback(onDisconnect, async () => {
      const selectedDevice = await navigator.bluetooth.requestDevice({
        // TODO: убрать для тестов показываем все устройства. Перед релизом вернуть фильтр по сервисам.
        // filters: [{ services: config.services }],
        acceptAllDevices: true,
        optionalServices: [...REQUIRED_SERVICES],
      });

      if (!this.isOperationActive()) {
        throw new DOMException("Подключение отменено.", "AbortError");
      }

      signal?.throwIfAborted();

      logsM.success(
        `${LOG_PREFIX} Устройство выбрано: "${selectedDevice.name ?? "Без имени"}" (ID: ${selectedDevice.id})`,
      );

      const gatt = selectedDevice.gatt;
      if (!gatt) {
        logsM.warn(
          `${LOG_PREFIX} У устройства "${selectedDevice.name ?? "Без имени"}" нет GATT-сервера.`,
        );
        return {
          device: { id: selectedDevice.id, name: selectedDevice.name ?? null },
          deviceInfo: getEmptyDeviceInfo(),
          batteryLevel: null,
        };
      }

      this.device = selectedDevice;

      await actionPromiseWithTimeout(
        gatt.connect(),
        GATT_CONNECT_TIMEOUT,
        "Превышено время ожидания ответа от устройства (таймаут GATT).",
      );

      if (!this.isOperationActive()) {
        await this.cleanupTransport();
        throw new DOMException("Подключение отменено.", "AbortError");
      }

      signal?.throwIfAborted();

      selectedDevice.addEventListener(
        GATT_DISCONNECT_EVENT,
        this.handleGattDisconnect,
      );

      return readConnectionData(
        selectedDevice.id,
        selectedDevice.name ?? null,
        (serviceUuid, characteristicUuid) =>
          readGattCharacteristic(gatt, serviceUuid, characteristicUuid),
        () => this.getBatteryLevel(),
        signal,
      );
    });
  };

  getBatteryLevel = async (): Promise<number | null> => {
    const gatt = this.device?.gatt;
    if (!gatt?.connected) {
      logsM.warn(
        `${LOG_PREFIX} Чтение батареи отклонено: GATT-сервер не подключён.`,
      );
      return null;
    }

    try {
      const value = await readGattCharacteristic(
        gatt,
        BATTERY.SERVICE,
        BATTERY.LEVEL,
      );
      if (value.byteLength === 0) {
        logsM.warn(
          `${LOG_PREFIX} Заряд батареи не прочитан: пустой ответ устройства.`,
        );
        return null;
      }
      return value.getUint8(0);
    } catch (error) {
      logsM.warn(
        `${LOG_PREFIX} Ошибка чтения заряда: ${getErrorMessage(error, "неизвестная")}`,
      );
      return null;
    }
  };

  protected override readonly beforeDisconnect = () => {
    this.device?.removeEventListener(
      GATT_DISCONNECT_EVENT,
      this.handleGattDisconnect,
    );
  };

  protected doDisconnect = () => {
    const gatt = this.device?.gatt;
    if (gatt?.connected) {
      gatt.disconnect();
    }
    this.device = null;
  };

  private readonly handleGattDisconnect = () => {
    this.notifyDisconnected();
  };
}
