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
  saveLogoutIntent?(generation: string, allUnconfirmed: boolean): boolean;
  clearLogoutIntent?(generation: string): void;
  notifyLogout?(generation: string): void;
  watchLogout?(onLogout: (generation: string) => void): () => void;
}

export function createAuthCoordination(
  origin: string,
  isNative: boolean,
): IAuthCoordination {
  const key = `iqos:auth:${origin}`;
  const logoutCookie = `__Host-iqos-logout-${encodeURIComponent(origin)}=`;
  const cookieAttributes = "Path=/; Secure; SameSite=Strict";
  let nativeQueue = Promise.resolve();
  let logoutChannel: BroadcastChannel | null = null;

  const readLogoutIntent = (generation: string): string | undefined => {
    const prefix = `${logoutCookie}${encodeURIComponent(generation)}:`;
    return document.cookie
      .split(";")
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith(prefix))
      ?.slice(prefix.length);
  };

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
        const logoutIntent =
          !isNative && phase === "ready"
            ? readLogoutIntent(marker.generation)
            : undefined;
        if (logoutIntent === "0" || logoutIntent === "1") {
          return {
            generation: marker.generation,
            phase: "logout-pending",
            allUnconfirmed: logoutIntent === "1",
          };
        }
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
    saveLogoutIntent(generation, allUnconfirmed) {
      if (isNative) return false;
      try {
        const value = allUnconfirmed ? "1" : "0";
        const intent = `${encodeURIComponent(generation)}:${value}`;
        document.cookie = `${logoutCookie}${intent}; Max-Age=31536000; ${cookieAttributes}`;
        return readLogoutIntent(generation) === value;
      } catch {
        return false;
      }
    },
    clearLogoutIntent(generation) {
      if (isNative) return;
      try {
        if (readLogoutIntent(generation) !== undefined)
          document.cookie = `${logoutCookie}; Max-Age=0; ${cookieAttributes}`;
      } catch {
        // A confirmed server revocation still prevents the session from refreshing.
      }
    },
    notifyLogout(generation) {
      try {
        logoutChannel?.postMessage(generation);
      } catch {
        // A failed tab notification must not prevent server revocation.
      }
    },
    watchLogout(onLogout) {
      if (isNative || typeof BroadcastChannel === "undefined") return () => {};

      const channel = new BroadcastChannel(`${key}:logout`);
      logoutChannel = channel;
      channel.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (typeof data === "string") onLogout(data);
      };
      return () => {
        channel.close();
        if (logoutChannel === channel) logoutChannel = null;
      };
    },
  };
}
