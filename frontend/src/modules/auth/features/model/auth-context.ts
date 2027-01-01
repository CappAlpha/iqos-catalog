import { createContext, use } from "react";

import type { AuthModel } from "./authM";

export const AuthContext = createContext<AuthModel | null>(null);

export function useAuth(): AuthModel {
  const auth = use(AuthContext);
  if (!auth) throw new Error("AuthContext is missing");
  return auth;
}
