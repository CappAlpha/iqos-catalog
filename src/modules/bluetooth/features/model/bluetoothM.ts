import { makeAutoObservable, observableRef, runInAction } from "mobx";

import { BLUETOOTH_SUPPORT } from "@/shared/config/platform";
import { actionPromiseWithTimeout } from "@/shared/lib/actionPromiseWithTimeout";
import { getErrorMessage } from "@/shared/lib/getErrorMessage";
import { logsM, type IAppLogger } from "@/shared/lib/logger";
import { normalizeBatteryLevel } from "@/shared/lib/normalizeBatteryLevel";

import { getBluetoothStrategy } from "../lib/getBluetoothStrategy";
import { getEmptyDeviceInfo } from "../lib/readDeviceInfo";
import {
  BATTERY_REFRESH_ERROR_MESSAGE,
  BLE_CONNECT_TIMEOUT_MS,
  BLE_DISCONNECT_TIMEOUT_MS,
  CONNECT_ERROR_FALLBACK_MESSAGE,
  CONNECT_TIMEOUT_MESSAGE,
  CONNECTION_LOST_MESSAGE,
  DEVICE_CONFIG,
  DEVICE_NOT_SELECTED_ERRORS,
  DISCONNECT_TIMEOUT_MESSAGE,
  UNSUPPORTED_MESSAGE,
} from "./constants";
import type {
  IBluetoothStrategy,
  IBluetoothConnectionResult,
  IBluetoothDevice,
  IBluetoothDeviceInfo,
  TBluetoothStatus,
} from "./types";

export class BluetoothM {
  device: IBluetoothDevice | null = null;
  status: TBluetoothStatus = "disconnected";
  error: string | null = null;
  batteryLevel: number | null = null;
  isRefreshingBattery = false;
  deviceInfo: IBluetoothDeviceInfo = getEmptyDeviceInfo();

  readonly #getStrategy: () => Promise<IBluetoothStrategy>;
  readonly #logsM: IAppLogger;

  #strategy: IBluetoothStrategy | null = null;
  #currentConnectionId = 0;
  #abortController: AbortController | null = null;

  constructor(
    getStrategy: () => Promise<IBluetoothStrategy>,
    logsM: IAppLogger,
  ) {
    this.#getStrategy = getStrategy;
    this.#logsM = logsM;

    makeAutoObservable(this, {
      device: observableRef,
      deviceInfo: observableRef,
    });
  }

  get isConnected() {
    return this.status === "connected";
  }
  get isConnecting() {
    return this.status === "connecting";
  }
  get isDisconnecting() {
    return this.status === "disconnecting";
  }

  get isSupported() {
    return BLUETOOTH_SUPPORT.transport !== null;
  }

  private readonly setConnected = ({
    device,
    batteryLevel,
    deviceInfo,
  }: IBluetoothConnectionResult) => {
    this.status = "connected";
    this.error = null;
    this.device = device;
    this.batteryLevel = batteryLevel;
    this.deviceInfo = deviceInfo;
  };

  private readonly resetConnection = (error: string | null = null) => {
    this.#strategy = null;
    this.device = null;
    this.status = "disconnected";
    this.error = error;
    this.batteryLevel = null;
    this.deviceInfo = getEmptyDeviceInfo();
  };

  private readonly abortConnection = (controller = this.#abortController) => {
    if (!controller || this.#abortController !== controller) return;

    controller.abort();
    this.#abortController = null;
  };

  private readonly isStaleConnection = (connectionId: number): boolean =>
    connectionId !== this.#currentConnectionId;

  private readonly isConnectionCancelled = (error: unknown): boolean => {
    const message = getErrorMessage(error, "");

    return (
      DEVICE_NOT_SELECTED_ERRORS.includes(message) ||
      (error instanceof DOMException &&
        (error.name === "NotFoundError" || error.name === "AbortError"))
    );
  };

  #cleanupStrategy(strategy: IBluetoothStrategy | null, errorMessage: string) {
    return strategy?.disconnect().catch((error) => {
      this.#logsM.error(errorMessage, error);
    });
  }

  connect = async () => {
    if (this.status !== "disconnected") {
      this.#logsM.warn(
        `[BLE_M] Отклонён повторный вызов connect. Статус: ${this.status}`,
      );
      return;
    }

    if (!this.isSupported) {
      this.#logsM.warn(`[BLE_M] ${UNSUPPORTED_MESSAGE}`);
      return;
    }

    const connectionId = ++this.#currentConnectionId;
    const logPrefix = `[BLE_M] [ID:${connectionId}]`;

    const controller = new AbortController();
    this.#abortController = controller;
    const signal = controller.signal;

    runInAction(() => {
      this.status = "connecting";
      this.error = null;
      this.batteryLevel = null;
      this.deviceInfo = getEmptyDeviceInfo();
    });

    let strategy: IBluetoothStrategy | null = null;

    try {
      strategy = await this.#getStrategy();

      if (this.isStaleConnection(connectionId)) {
        this.abortConnection(controller);
        await strategy.disconnect();
        return;
      }

      this.#strategy = strategy;

      const connection = await actionPromiseWithTimeout(
        strategy.connect(
          DEVICE_CONFIG,
          () => this.handleDeviceDisconnect(connectionId),
          signal,
        ),
        BLE_CONNECT_TIMEOUT_MS,
        CONNECT_TIMEOUT_MESSAGE,
      );

      if (this.isStaleConnection(connectionId)) {
        this.#logsM.warn(
          `${logPrefix} Подключение устарело (актуальный ID: ${this.#currentConnectionId}). Освобождение ресурсов.`,
        );
        this.abortConnection(controller);
        await this.#cleanupStrategy(
          strategy,
          `${logPrefix} Ошибка при освобождении ресурсов`,
        );
        return;
      }

      this.#logsM.success(
        `${logPrefix} BLE-устройство подключено: "${connection.device.name ?? "без имени"}", ` +
          `FW=${connection.deviceInfo.firmwareRevision ?? "N/A"}, ` +
          `HW=${connection.deviceInfo.hardwareRevision ?? "N/A"}, ` +
          `заряд=${connection.batteryLevel !== null ? `${connection.batteryLevel}%` : "не прочитан"}.`,
      );

      runInAction(() => this.setConnected(connection));
    } catch (error) {
      this.abortConnection(controller);
      if (this.isStaleConnection(connectionId)) return;

      this.#logsM.error(`${logPrefix} Сбой подключения`, error);
      await this.#cleanupStrategy(
        strategy,
        `${logPrefix} Ошибка при принудительном отключении`,
      );

      if (this.isStaleConnection(connectionId)) return;
      runInAction(() => {
        const message = this.isConnectionCancelled(error)
          ? null
          : getErrorMessage(error, CONNECT_ERROR_FALLBACK_MESSAGE);
        this.resetConnection(message);
      });
    }
  };

  private readonly handleDeviceDisconnect = (connectionId: number) => {
    if (this.isStaleConnection(connectionId) || !this.#strategy) return;

    this.#currentConnectionId++;
    this.abortConnection();

    runInAction(() => {
      this.#logsM.warn(`[BLE_M] ${CONNECTION_LOST_MESSAGE}`);
      this.resetConnection(CONNECTION_LOST_MESSAGE);
    });
  };

  disconnect = async () => {
    if (this.isDisconnecting) {
      this.#logsM.warn("[BLE_M] Отключение уже выполняется.");
      return;
    }
    if (!this.isConnected && !this.isConnecting) {
      this.#logsM.warn(
        `[BLE_M] Отключение отклонено: устройство не подключено. Статус: ${this.status}`,
      );
      return;
    }

    this.#currentConnectionId++;

    this.abortConnection();

    runInAction(() => {
      this.status = "disconnecting";
      this.error = null;
    });

    try {
      if (!this.#strategy) {
        this.#logsM.warn(
          "[BLE_M] Стратегия отсутствует, физический disconnect пропущен.",
        );
        return;
      }

      await actionPromiseWithTimeout(
        this.#strategy.disconnect(),
        BLE_DISCONNECT_TIMEOUT_MS,
        DISCONNECT_TIMEOUT_MESSAGE,
      );
    } catch (error) {
      this.#logsM.error("[BLE_M] Отключение завершилось с ошибкой", error);
    } finally {
      runInAction(() => this.resetConnection());
    }
  };

  refreshBattery = async (): Promise<void> => {
    if (!this.isConnected) {
      this.#logsM.warn(
        "[BLE_M] Обновление батареи отклонено: устройство не подключено.",
      );
      return;
    }

    if (this.isRefreshingBattery) {
      this.#logsM.warn(
        "[BLE_M] Обновление батареи отклонено: предыдущее чтение ещё выполняется.",
      );
      return;
    }

    const connectionId = this.#currentConnectionId;
    this.isRefreshingBattery = true;

    try {
      const batteryLevel = await this.#strategy?.getBatteryLevel();
      const level = normalizeBatteryLevel(batteryLevel ?? null);

      if (!this.isConnected || this.isStaleConnection(connectionId)) {
        this.#logsM.warn(
          "[BLE_M] Чтение батареи отменено: за время ожидания устройство отключилось.",
        );
        return;
      }

      runInAction(() => {
        this.batteryLevel = level;
      });
    } catch (error) {
      if (!this.isConnected || this.isStaleConnection(connectionId)) return;

      const message = getErrorMessage(error, BATTERY_REFRESH_ERROR_MESSAGE);
      this.#logsM.error("[BLE_M] Ошибка чтения заряда батареи", error);

      runInAction(() => {
        this.error = message;
      });
    } finally {
      runInAction(() => {
        this.isRefreshingBattery = false;
      });
    }
  };

  cancelIfConnecting = () => {
    if (this.isConnecting) {
      void this.disconnect();
    }
  };
}

export const bluetoothM = new BluetoothM(getBluetoothStrategy, logsM);
