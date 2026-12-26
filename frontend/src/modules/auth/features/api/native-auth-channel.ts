import { Capacitor, registerPlugin } from "@capacitor/core";

import { ApiError, apiError } from "@/shared/api";

import type { ICredentials, TCredentialAction } from "../model/types";
import { RegistrationStorageError, type IAuthChannel } from "./auth-channel";

interface INativeAuthPlugin {
  exchange(options: {
    origin: string;
    action: TCredentialAction | "refresh" | "logout";
    username?: string;
    password?: string;
  }): Promise<{ status: number; body?: unknown }>;
}

const NativeAuth = registerPlugin<INativeAuthPlugin>("CatalogAuth");

export function createNativeChannel(origin: string): IAuthChannel {
  const exchange = async (
    action: TCredentialAction | "refresh" | "logout",
    credentials?: ICredentials,
  ) => {
    if (!Capacitor.isPluginAvailable("CatalogAuth"))
      throw new ApiError("UNAVAILABLE");

    let response: Awaited<ReturnType<INativeAuthPlugin["exchange"]>>;
    try {
      response = await NativeAuth.exchange({ origin, action, ...credentials });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error) {
        if (error.code === "STORAGE_ERROR") {
          const data = "data" in error ? error.data : null;
          if (
            action === "register" &&
            data &&
            typeof data === "object" &&
            "registered" in data &&
            data.registered === true
          )
            throw new RegistrationStorageError();
          throw new ApiError("STORAGE_ERROR");
        }
        if (error.code === "UNAVAILABLE") throw new ApiError("UNAVAILABLE");
      }
      throw new ApiError("NETWORK_UNCERTAIN");
    }

    const expected =
      action === "logout" ? 204 : action === "register" ? 201 : 200;
    if (response.status !== expected)
      throw apiError(response.status, response.body);
    return response.body;
  };

  return {
    verifyCookie: false,
    issue: exchange,
    refresh: () => exchange("refresh"),
    logout: async () => {
      await exchange("logout");
    },
  };
}
