import { ApiClient } from "@/shared/api";

import { AuthModel } from "../model/authM";
import { createWebChannel, type IAuthChannel } from "./auth-channel";
import { createAuthCoordination } from "./auth-coordination";
import { AuthSession } from "./auth-session";

function androidChannel(origin: string): IAuthChannel {
  const load = () =>
    import("./native-auth-channel").then(({ createNativeChannel }) =>
      createNativeChannel(origin),
    );
  return {
    verifyCookie: false,
    issue: async (action, credentials) =>
      (await load()).issue(action, credentials),
    refresh: async () => (await load()).refresh(),
    logout: async () => (await load()).logout(),
  };
}

export function createAuthModel(
  origin: string | null,
  isAndroid: boolean,
  isNative: boolean,
): AuthModel {
  return new AuthModel((publish) => {
    if (!origin || (isNative && !isAndroid)) return null;

    const api = new ApiClient(origin);
    const channel =
      import.meta.env.MODE === "capacitor" && isAndroid
        ? androidChannel(origin)
        : createWebChannel(api);
    return new AuthSession(
      api,
      channel,
      createAuthCoordination(origin, isAndroid),
      publish,
    );
  });
}

export function watchAuth(
  auth: AuthModel,
  origin: string | null,
  isAndroid: boolean,
): () => void {
  const hidePrivateView = () => {
    document.documentElement.dataset.authCheck = "";
  };
  let version = 0;
  const checkSession = (verifyProfile: boolean) => {
    const current = ++version;
    void auth.reconcile(verifyProfile).finally(() => {
      if (current === version && document.visibilityState === "visible") {
        delete document.documentElement.dataset.authCheck;
      }
    });
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") checkSession(true);
    else hidePrivateView();
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) checkSession(true);
  };
  const onStorage = ({ key }: StorageEvent) => {
    const affectsSession = key === null || key === `iqos:auth:${origin}`;
    if (!affectsSession || document.visibilityState !== "visible") return;
    hidePrivateView();
    checkSession(false);
  };
  let removeNativeListener = () => {};
  let closed = false;
  if (import.meta.env.MODE === "capacitor" && isAndroid) {
    void import("@capacitor/app")
      .then(async ({ App }) => {
        const listener = await App.addListener(
          "appStateChange",
          ({ isActive }) => {
            if (closed) return;
            if (isActive) checkSession(true);
            else hidePrivateView();
          },
        );
        if (closed) await listener.remove();
        else
          removeNativeListener = () => {
            void listener.remove().catch(() => undefined);
          };
      })
      .catch(() => undefined);
  }

  void auth.reconcile();
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("pagehide", hidePrivateView);
  window.addEventListener("storage", onStorage);

  return () => {
    closed = true;
    removeNativeListener();
    version += 1;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("pagehide", hidePrivateView);
    window.removeEventListener("storage", onStorage);
    delete document.documentElement.dataset.authCheck;
  };
}
