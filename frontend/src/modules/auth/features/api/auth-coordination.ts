import { ApiError } from "@/shared/api";

const SessionPhases = [
  "ready",
  "guest",
  "refreshing",
  "signing-in",
  "expired",
  "blocked",
  "logout-pending",
] as const;

export interface ISessionMarker {
  generation: string;
  phase: (typeof SessionPhases)[number];
  allUnconfirmed?: boolean;
}

export interface IAuthCoordination {
  read(): ISessionMarker;
  write(marker: ISessionMarker): void;
  lock<T>(operation: () => T | Promise<T>): Promise<T>;
}

export function createAuthCoordination(
  origin: string,
  isNative: boolean,
): IAuthCoordination {
  const key = `iqos:auth:${origin}`;
  let nativeQueue = Promise.resolve();

  return {
    read() {
      try {
        const raw = localStorage.getItem(key);
        if (raw === null) return { phase: "ready", generation: "" };

        const marker: unknown = JSON.parse(raw);
        if (
          typeof marker !== "object" ||
          marker === null ||
          !("generation" in marker) ||
          typeof marker.generation !== "string" ||
          !("phase" in marker)
        )
          throw new ApiError("STORAGE_ERROR");

        const phase = SessionPhases.find(
          (candidate) => candidate === marker.phase,
        );
        if (!phase) throw new ApiError("STORAGE_ERROR");
        return {
          generation: marker.generation,
          phase,
          allUnconfirmed:
            "allUnconfirmed" in marker && marker.allUnconfirmed === true,
        };
      } catch {
        throw new ApiError("STORAGE_ERROR");
      }
    },
    write(marker) {
      try {
        localStorage.setItem(key, JSON.stringify(marker));
      } catch {
        throw new ApiError("STORAGE_ERROR");
      }
    },
    async lock(operation) {
      if (isNative) {
        const result = nativeQueue.then(operation);
        nativeQueue = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      }

      if (!globalThis.navigator?.locks) throw new ApiError("UNAVAILABLE");
      return navigator.locks.request(key, operation);
    },
  };
}
