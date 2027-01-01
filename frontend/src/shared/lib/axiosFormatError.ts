import axios from "axios";

import { getErrorMessage } from "./getErrorMessage";
import { showToast } from "./showToast";

interface IFormatErrorOptions {
  prefix?: string;
  showToast?: boolean;
}

function getServerMessage(data: unknown): string | undefined {
  if (typeof data === "string") return data;
  if (data === null || typeof data !== "object") return undefined;

  const body = data as Record<string, unknown>;
  const message = body.message ?? body.error;
  return typeof message === "string" ? message : undefined;
}

function getFormattedErrorMessage(error: unknown, timeoutMs: number): string {
  if (!axios.isAxiosError<unknown, unknown>(error)) {
    return getErrorMessage(error, "Неизвестная ошибка");
  }

  if (error.code === "ECONNABORTED" || error.message.includes("timeout")) {
    return `Таймаут (${timeoutMs}мс)`;
  }

  if (error.response) {
    const serverMessage = getServerMessage(error.response.data);
    return serverMessage
      ? `Ошибка сервера: ${serverMessage}`
      : `Ошибка сервера (${error.response.status})`;
  }

  if (error.request) {
    return "Сетевая ошибка (CORS или проблемы с соединением)";
  }

  return error.message;
}

export function formatError(
  error: unknown,
  timeoutMs: number,
  options: IFormatErrorOptions | string = {},
): Error {
  const errorOptions =
    typeof options === "string" ? { prefix: options } : options;
  const { prefix, showToast: shouldShowToast = true } = errorOptions;

  const messagePrefix = prefix ? `${prefix}: ` : "";
  const errorMessage = getFormattedErrorMessage(error, timeoutMs);
  const fullMessage = `${messagePrefix}${errorMessage}`;

  if (shouldShowToast) {
    showToast({ title: fullMessage, type: "error" });
  }

  return error instanceof Error
    ? new Error(fullMessage, { cause: error })
    : new Error(fullMessage);
}
