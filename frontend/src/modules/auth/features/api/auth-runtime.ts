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
    hasPendingLogout: async () => (await load()).hasPendingLogout(),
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
  let version = 0;
  let needsProfile = document.visibilityState !== "visible";
  let isNativeActive = true;
  const isVisible = () =>
    isNativeActive && document.visibilityState === "visible";
  const hidePrivateView = () => {
    document.documentElement.dataset.authCheck = "";
    needsProfile = true;
    version += 1;
  };
  const checkSession = () => {
    if (!isVisible()) return;

    document.documentElement.dataset.authCheck = "";
    const current = ++version;
    void auth.reconcile(needsProfile).finally(() => {
      if (current === version && isVisible()) {
        needsProfile = false;
        delete document.documentElement.dataset.authCheck;
      }
    });
  };
  const onVisibilityChange = () => {
    if (!isVisible()) hidePrivateView();
    else if (needsProfile) checkSession();
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted && needsProfile) checkSession();
  };
  const onStorage = ({ key }: StorageEvent) => {
    if (key === null || key === `iqos:auth:${origin}`) checkSession();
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
            isNativeActive = isActive;
            onVisibilityChange();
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

  const stopWatchingLogout = auth.watchLogout();
  if (isVisible()) checkSession();
  else hidePrivateView();
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("pagehide", hidePrivateView);
  window.addEventListener("storage", onStorage);

  return () => {
    closed = true;
    stopWatchingLogout();
    removeNativeListener();
    version += 1;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("pagehide", hidePrivateView);
    window.removeEventListener("storage", onStorage);
    delete document.documentElement.dataset.authCheck;
  };
}
