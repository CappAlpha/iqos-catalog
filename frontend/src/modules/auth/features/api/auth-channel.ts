import { ApiError, ensureOnline, type ApiClient } from "@/shared/api";

import type {
  IAuthUser,
  ICredentials,
  TCredentialAction,
} from "../model/types";

export interface IAuthChannel {
  issue(action: TCredentialAction, credentials: ICredentials): Promise<unknown>;
  refresh(): Promise<unknown>;
  logout(): Promise<void>;
  hasPendingLogout?(): Promise<boolean>;
  verifyCookie: boolean;
}

export class RegistrationStorageError extends ApiError {
  constructor() {
    super("STORAGE_ERROR");
  }
}

export interface IAccess {
  user: IAuthUser;
  token: string;
  sessionId: string;
  expiresAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readUser(value: unknown): IAuthUser {
  const user = isRecord(value) && value.user;
  if (
    !isRecord(user) ||
    typeof user.id !== "string" ||
    typeof user.username !== "string"
  ) {
    throw new ApiError("BAD_RESPONSE");
  }
  return { id: user.id, username: user.username };
}

export function readAccess(value: unknown, startedAt: number): IAccess {
  const user = readUser(value);
  if (!isRecord(value)) throw new ApiError("BAD_RESPONSE");

  const { accessToken, expiresIn, tokenType } = value;
  if (
    typeof accessToken !== "string" ||
    accessToken.length > 4096 ||
    !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(accessToken) ||
    typeof expiresIn !== "number" ||
    !Number.isSafeInteger(expiresIn) ||
    expiresIn < 0 ||
    tokenType !== "Bearer"
  ) {
    throw new ApiError("BAD_RESPONSE");
  }

  // The unverified JWT payload is used only to compare two responses from the configured API.
  const payload = accessToken.split(".")[1];
  let claims: unknown;
  try {
    claims = JSON.parse(
      atob(payload.replaceAll("-", "+").replaceAll("_", "/")),
    );
  } catch {
    throw new ApiError("BAD_RESPONSE");
  }
  if (
    !isRecord(claims) ||
    claims.sub !== user.id ||
    typeof claims.sid !== "string" ||
    !claims.sid
  ) {
    throw new ApiError("BAD_RESPONSE");
  }
  return {
    user,
    token: accessToken,
    sessionId: claims.sid,
    expiresAt: startedAt + (expiresIn - 1) * 1000,
  };
}

export function createWebChannel(api: ApiClient): IAuthChannel {
  return {
    verifyCookie: true,
    issue: (action, credentials) => api.webAuth(action, credentials),
    refresh: () => api.webAuth("refresh", {}),
    logout: async () => {
      ensureOnline();
      await api.webAuth("logout", {});
    },
  };
}
