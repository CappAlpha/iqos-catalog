import type { IAppLogger } from "@/shared/lib/logger";

import { getErrorMessage } from "./getErrorMessage";

/**
 * Общая реализация lifecycle для стратегий подключения к физическому устройству.
 *
 * Конкретная стратегия предоставляет реализацию физического отключения.
 */
export abstract class BaseConnectionStrategy {
  protected abstract readonly logPrefix: string;
  protected abstract readonly disconnectErrorMessage: string;

  private onDisconnectCallback: (() => void) | null = null;
  private cleanupPromise: Promise<void> | null = null;
  private readonly logger: IAppLogger;

  /**
   * Создаёт lifecycle-объект с переданным logger.
   *
   * @param logger logger транспорта, используемый для ошибок cleanup;
   */
  protected constructor(logger: IAppLogger) {
    this.logger = logger;
  }

  /**
   * Уведомляет владельца стратегии о системном отключении устройства.
   *
   * Callback вызывается после завершения cleanup, чтобы store не начал новую
   * операцию до снятия слушателей и закрытия физического соединения.
   */
  protected notifyDisconnected(): void {
    const callback = this.onDisconnectCallback;
    void this.runCleanup().finally(() => callback?.());
  }

  /**
   * Выполняет физическое отключение устройства.
   *
   * Реализация может быть синхронной или асинхронной. Ошибки перехватываются
   * базовым классом и записываются в logger, поэтому наружу они не выбрасываются.
   */
  protected abstract doDisconnect(): void | Promise<void>;

  /**
   * Выполняет модульную очистку перед физическим отключением.
   *
   * Используется для снятия event listeners и обнуления platform-specific ссылок.
   */
  protected beforeDisconnect?(): void | Promise<void>;

  /**
   * Регистрирует callback отключения и выполняет операцию подключения.
   *
   * При любой ошибке операции cleanup выполняется до повторного выброса исходной
   * ошибки, чтобы не оставлять открытый порт или GATT-соединение.
   *
   * @param onDisconnect callback системного отключения устройства;
   * @param action platform-specific операция подключения;
   * @returns результат операции подключения;
   */
  protected async withDisconnectCallback<TActionResult>(
    onDisconnect: () => void,
    action: () => Promise<TActionResult>,
  ): Promise<TActionResult> {
    this.onDisconnectCallback = onDisconnect;

    try {
      return await action();
    } catch (error) {
      await this.runCleanup();
      throw error;
    }
  }

  /** Возвращает `true`, пока текущая попытка не была отменена или очищена. */
  protected isOperationActive(): boolean {
    return this.onDisconnectCallback !== null;
  }

  /** Принудительно очищает transport state после позднего результата операции. */
  protected cleanupTransport(): Promise<void> {
    return this.runCleanup(true);
  }

  /**
   * Снимает callback, выполняет модульную очистку и закрывает физическое соединение.
   *
   * Параллельные вызовы ожидают один и тот же процесс очистки.
   */
  private async runCleanup(force = false): Promise<void> {
    if (this.cleanupPromise) return this.cleanupPromise;

    if (!this.isOperationActive() && !force) return;
    this.onDisconnectCallback = null;

    const cleanupPromise = (async () => {
      try {
        await this.beforeDisconnect?.();
      } catch (error: unknown) {
        this.logCleanupError(error);
      }

      try {
        await this.doDisconnect();
      } catch (error: unknown) {
        this.logCleanupError(error);
      }
    })();
    this.cleanupPromise = cleanupPromise;

    try {
      await cleanupPromise;
    } finally {
      this.cleanupPromise = null;
    }
  }

  private logCleanupError(error: unknown): void {
    this.logger.warn(
      `${this.logPrefix} ${this.disconnectErrorMessage}: ${getErrorMessage(error, "неизвестная")}`,
    );
  }

  /**
   * Выполняет ручное отключение и дожидается завершения cleanup.
   *
   * Ручное отключение не вызывает callback системного отключения.
   *
   * @returns Promise, завершающийся после физического отключения;
   */
  disconnect(): Promise<void> {
    return this.runCleanup();
  }
}
