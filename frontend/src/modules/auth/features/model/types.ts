import type { ApiError } from "@/shared/api";

export interface IAuthUser {
  id: string;
  username: string;
}

export interface ICredentials {
  username: string;
  password: string;
}

export type TCredentialAction = "login" | "register";

export type TAuthView =
  | {
      status:
        "loading" | "restore-required" | "expired" | "blocked" | "unavailable";
    }
  | { status: "guest"; allUnconfirmed?: true }
  | { status: "logout-pending"; allUnconfirmed?: true; isStored?: false }
  | { status: "active"; user: IAuthUser };

export type TCredentialResult =
  | { status: "success" }
  | { status: "failure"; error: ApiError; registered: boolean };
