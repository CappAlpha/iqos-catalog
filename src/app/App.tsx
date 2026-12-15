import { Suspense, useEffect } from "react";
import { preconnect, prefetchDNS } from "react-dom";
import { Toaster } from "sonner";

import "@/app/styles/global.scss";
import { IQOS_ORIGIN } from "@/shared/config/env";
import { IS_ANDROID } from "@/shared/config/platform";
import { useVh } from "@/shared/hooks/useVh";
import { PageLoader } from "@/shared/ui/PageLoader";

import { AppRoutes } from "./routes/AppRoutes";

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

  return (
    <>
      <Suspense fallback={<PageLoader />}>
        <AppRoutes />
      </Suspense>
      <div className="toast-layer">
        <Toaster position="top-center" richColors className="toast-root" />
      </div>
    </>
  );
};

export default App;
