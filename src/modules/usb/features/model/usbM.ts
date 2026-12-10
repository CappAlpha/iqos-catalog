import { makeAutoObservable, observableRef, runInAction } from "mobx";

import { USB_SUPPORT } from "@/shared/config/platform";
import { actionPromiseWithTimeout } from "@/shared/lib/actionPromiseWithTimeout";
import { getErrorMessage } from "@/shared/lib/getErrorMessage";
import { logsM, type IAppLogger } from "@/shared/lib/logger";
import { normalizeBatteryLevel } from "@/shared/lib/normalizeBatteryLevel";

import { getUsbStrategy } from "../lib/getUsbStrategy";
import {
  BATTERY_REFRESH_ERROR_MESSAGE,
  CONNECT_ERROR_FALLBACK_MESSAGE,
  CONNECTION_LOST_MESSAGE,
  CONNECT_TIMEOUT_MESSAGE,
  DEVICE_NOT_SELECTED_ERROR,
  DISCONNECT_TIMEOUT_MESSAGE,
  UNSUPPORTED_MESSAGE,
  USB_CONFIG,
  USB_CONNECT_TIMEOUT_MS,
  USB_DISCONNECT_TIMEOUT_MS,
} from "./constants";
import type {
  IUsbStrategy,
  IUsbConnectionResult,
  IUsbDeviceInfo,
  TUsbStatus,
} from "./types";

export class UsbM {
  device: IUsbDeviceInfo | null = null;
  status: TUsbStatus = "disconnected";
  error: string | null = null;
  batteryAvailable = false;
  batteryLevel: number | null = null;
  isRefreshingBattery = false;

  readonly #getStrategy: () => Promise<IUsbStrategy>;
  readonly #logsM: IAppLogger;

  #strategy: IUsbStrategy | null = null;
  #currentConnectionId = 0;

  constructor(getStrategy: () => Promise<IUsbStrategy>, logsM: IAppLogger) {
    this.#getStrategy = getStrategy;
    this.#logsM = logsM;
    makeAutoObservable(this, { device: observableRef });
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
    return USB_SUPPORT.transport !== null;
  }

  private readonly setConnected = ({
    device,
    batteryAvailable,
    batteryLevel,
  }: IUsbConnectionResult) => {
    const normalizedBatteryLevel = normalizeBatteryLevel(batteryLevel);
    this.status = "connected";
    this.error = null;
    this.device = device;
    this.batteryAvailable = batteryAvailable && normalizedBatteryLevel !== null;
    this.batteryLevel = normalizedBatteryLevel;
  };

  private readonly resetConnection = (error: string | null = null) => {
    this.#strategy = null;
    this.device = null;
    this.status = "disconnected";
    this.error = error;
    this.batteryAvailable = false;
    this.batteryLevel = null;
  };

  readonly #isStaleConnection = (connectionId: number): boolean =>
    connectionId !== this.#currentConnectionId;

  private readonly isConnectionCancelled = (error: unknown): boolean => {
    const message = getErrorMessage(error, "");

    return (
      message === DEVICE_NOT_SELECTED_ERROR ||
      (error instanceof DOMException &&
        (error.name === "NotFoundError" || error.name === "AbortError"))
    );
  };

  #cleanupStrategy(strategy: IUsbStrategy | null, errorMessage: string) {
    return strategy?.disconnect().catch((error) => {
      this.#logsM.error(errorMessage, error);
    });
  }

  connect = async () => {
    if (this.status !== "disconnected") {
      this.#logsM.warn(
        `[USB_M] Повторное подключение отклонено. Статус: ${this.status}`,
      );
      return;
    }

    if (!this.isSupported) {
      this.#logsM.warn(`[USB_M] ${UNSUPPORTED_MESSAGE}`);
      return;
    }

    const connectionId = ++this.#currentConnectionId;
    const logPrefix = `[USB_M] [ID:${connectionId}]`;

    runInAction(() => {
      this.status = "connecting";
      this.error = null;
      this.batteryAvailable = false;
      this.batteryLevel = null;
    });

    let strategy: IUsbStrategy | null = null;

    try {
      strategy = await this.#getStrategy();

      if (this.#isStaleConnection(connectionId)) {
        this.#logsM.warn(
          `${logPrefix} Подключение устарело (актуальный ID: ${this.#currentConnectionId}). Освобождение ресурсов.`,
        );
        await strategy.disconnect();
        return;
      }

      this.#strategy = strategy;

      const connection = await actionPromiseWithTimeout(
        strategy.connect(USB_CONFIG, () =>
          this.handleDeviceDisconnect(connectionId),
        ),
        USB_CONNECT_TIMEOUT_MS,
        CONNECT_TIMEOUT_MESSAGE,
      );

      if (this.#isStaleConnection(connectionId)) {
        await this.#cleanupStrategy(
          strategy,
          `${logPrefix} Ошибка при освобождении ресурсов`,
        );
        return;
      }

      this.#logsM.success(
        `${logPrefix} Устройство подключено: ${connection.device.productName ?? "без имени"}.`,
      );
      runInAction(() => this.setConnected(connection));
    } catch (error) {
      if (this.#isStaleConnection(connectionId)) return;

      this.#logsM.error(`${logPrefix} Сбой подключения`, error);
      await this.#cleanupStrategy(
        strategy,
        `${logPrefix} Ошибка при принудительном отключении`,
      );

      if (this.#isStaleConnection(connectionId)) return;
      runInAction(() => {
        const message = this.isConnectionCancelled(error)
          ? null
          : getErrorMessage(error, CONNECT_ERROR_FALLBACK_MESSAGE);
        this.resetConnection(message);
      });
    }
  };

  private readonly handleDeviceDisconnect = (connectionId: number) => {
    if (this.#isStaleConnection(connectionId) || !this.#strategy) return;
    this.#currentConnectionId++;

    runInAction(() => {
      this.#logsM.warn(`[USB_M] ${CONNECTION_LOST_MESSAGE}`);
      this.resetConnection(CONNECTION_LOST_MESSAGE);
    });
  };

  disconnect = async () => {
    if (this.isDisconnecting) {
      this.#logsM.warn("[USB_M] Отключение уже выполняется.");
      return;
    }
    if (!this.isConnected && !this.isConnecting) {
      this.#logsM.warn(
        `[USB_M] Отключение отклонено: устройство не подключено. Статус: ${this.status}`,
      );
      return;
    }

    runInAction(() => {
      this.status = "disconnecting";
      this.error = null;
    });

    this.#currentConnectionId++;

    try {
      await actionPromiseWithTimeout(
        this.#strategy?.disconnect() ?? Promise.resolve(),
        USB_DISCONNECT_TIMEOUT_MS,
        DISCONNECT_TIMEOUT_MESSAGE,
      );
    } catch (error) {
      this.#logsM.error(
        "[USB_M] Физическое отключение не завершилось штатно",
        error,
      );
    } finally {
      runInAction(() => this.resetConnection());
    }
  };

  refreshBattery = async () => {
    if (
      !this.isConnected ||
      !this.batteryAvailable ||
      this.isRefreshingBattery
    ) {
      return;
    }

    const connectionId = this.#currentConnectionId;
    this.isRefreshingBattery = true;
    try {
      const batteryLevel = await this.#strategy?.getBatteryLevel();
      const level = normalizeBatteryLevel(batteryLevel ?? null);

      if (!this.isConnected || this.#isStaleConnection(connectionId)) return;

      runInAction(() => {
        if (level === null) this.batteryAvailable = false;
        this.batteryLevel = level;
      });
    } catch (error) {
      if (!this.isConnected || this.#isStaleConnection(connectionId)) return;

      this.#logsM.error("[USB_M] Ошибка чтения заряда батареи", error);

      runInAction(() => {
        this.error = getErrorMessage(error, BATTERY_REFRESH_ERROR_MESSAGE);
      });
    } finally {
      runInAction(() => {
        this.isRefreshingBattery = false;
      });
    }
  };
}

export const usbM = new UsbM(getUsbStrategy, logsM);
