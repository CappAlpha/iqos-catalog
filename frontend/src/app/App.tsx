import { Suspense, useEffect } from "react";
import { preconnect, prefetchDNS } from "react-dom";
import { Toaster } from "sonner";

import "@/app/styles/global.scss";
import { AuthContext, createAuthModel, watchAuth } from "@/modules/auth";
import { cartM } from "@/modules/cart";
import { watchCatalog } from "@/modules/catalog";
import { API_ORIGIN, IQOS_ORIGIN } from "@/shared/config/env";
import { IS_ANDROID, IS_CAPACITOR } from "@/shared/config/platform";
import { useVh } from "@/shared/hooks/useVh";
import { PageLoader } from "@/shared/ui/PageLoader";

import { AppRoutes } from "./routes/AppRoutes";

const authM = createAuthModel(API_ORIGIN, IS_ANDROID, IS_CAPACITOR);

const checkForAndroidUpdate = () => {
  if (import.meta.env.MODE !== "capacitor" || !IS_ANDROID) return;

  void import("@/shared/lib/apkUpdater")
    .then(({ checkApkUpdate }) => checkApkUpdate())
    .catch((error: unknown) => {
      console.error("Ошибка проверки обновления приложения", error);
    });
};

const App = () => {
  preconnect(IQOS_ORIGIN);
  prefetchDNS(IQOS_ORIGIN);

  useVh();

  useEffect(checkForAndroidUpdate, []);
  useEffect(() => watchAuth(authM, API_ORIGIN, IS_ANDROID), []);
  useEffect(() => {
    const unsubscribe = watchCatalog(cartM.syncCatalogAndNotify);
    void cartM.loadStore();
    return unsubscribe;
  }, []);

  return (
    <>
      <AuthContext value={authM}>
        <Suspense fallback={<PageLoader />}>
          <AppRoutes />
        </Suspense>
      </AuthContext>
      <div className="toast-layer">
        <Toaster position="top-center" richColors className="toast-root" />
      </div>
    </>
  );
};

export default App;
