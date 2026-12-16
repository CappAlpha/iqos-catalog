import { makeAutoObservable, observableShallow } from "mobx";

import { IS_DEV } from "@/shared/config/env";

import type { IAppLogger, ILogEntry, TLogType } from "./types";

const timeFormatter = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const CONSOLE_LOG_LEVELS: readonly TLogType[] = IS_DEV
  ? ["info", "success", "warn", "error"]
  : ["warn", "error"];

function formatLogError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message;
  if (error === null || error === undefined) return "";

  switch (typeof error) {
    case "string":
      return error;
    case "number":
    case "boolean":
    case "symbol":
    case "bigint":
    case "function":
      return String(error);
  }

  try {
    return JSON.stringify(error) ?? "";
  } catch {
    const errorObject = error as { toString?: unknown };
    if (
      typeof errorObject.toString === "function" &&
      errorObject.toString !== Object.prototype.toString
    ) {
      return (errorObject as { toString(): string }).toString();
    }

    return "[Unserializable Object]";
  }
}

class LogsM implements IAppLogger {
  logs: ILogEntry[] = [];
  private readonly maxLogsCount = 500;
  private logCounter = 0;

  constructor() {
    makeAutoObservable(this, {
      logs: observableShallow,
    });
  }

  private readonly addLog = (
    type: TLogType,
    message: string,
    error?: string,
  ) => {
    this.logCounter++;
    const newEntry: ILogEntry = {
      id: `${Date.now()}-${this.logCounter}`,
      timestamp: new Date(),
      type,
      message,
      error,
    };

    this.logs.push(newEntry);
    if (this.logs.length > this.maxLogsCount) {
      this.logs.shift();
    }

    if (!CONSOLE_LOG_LEVELS.includes(type)) return;

    const time = timeFormatter.format(newEntry.timestamp);
    const consoleMessage = `[${time}] [${type.toUpperCase()}] ${message}`;

    if (type === "error") {
      console.error(consoleMessage, error ?? "");
    } else if (type === "warn") {
      console.warn(consoleMessage);
    } else if (type === "success") {
      console.log(`%c${consoleMessage}`, "color: #4caf50; font-weight: bold;");
    } else {
      console.log(consoleMessage);
    }
  };

  info = (message: string) => this.addLog("info", message);

  success = (message: string) => this.addLog("success", message);

  warn = (message: string) => this.addLog("warn", message);

  error = (message: string, error?: unknown) => {
    const errorDetails = formatLogError(error);
    this.addLog("error", message, errorDetails);
  };
}

export const logsM = new LogsM();
