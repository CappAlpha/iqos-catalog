import { reaction } from "mobx";
import { observer } from "mobx-react-lite";
import { queryClient } from "mobx-tanstack-query/preset";
import { Suspense, useEffect } from "react";
import { preconnect, prefetchDNS } from "react-dom";
import { Toaster } from "sonner";

import "@/app/styles/global.scss";
import { AuthContext, createAuthModel, watchAuth } from "@/modules/auth";
import {
  cartM,
  createOrderSender,
  createOrdersFetcher,
  OrdersContext,
  OrdersModel,
} from "@/modules/cart";
import { API_ORIGIN, IQOS_ORIGIN } from "@/shared/config/env";
import { IS_ANDROID, IS_CAPACITOR } from "@/shared/config/platform";
import { useVh } from "@/shared/hooks/useVh";
import { PageLoader } from "@/shared/ui/PageLoader";

import { AppRoutes } from "./routes/AppRoutes";

const authM = createAuthModel(API_ORIGIN, IS_ANDROID, IS_CAPACITOR);
const sendOrder = createOrderSender(API_ORIGIN, authM.withUserAccess);
const ordersM = new OrdersModel(
  API_ORIGIN,
  createOrdersFetcher(API_ORIGIN, authM.withUserAccess),
  queryClient,
);

const checkForAndroidUpdate = () => {
  if (import.meta.env.MODE !== "capacitor" || !IS_ANDROID) return;

  void import("@/shared/lib/apkUpdater")
    .then(({ checkApkUpdate }) => checkApkUpdate())
    .catch((error: unknown) => {
      console.error("Ошибка проверки обновления приложения", error);
    });
};

const AppToaster = observer(() => (
  <div className="toast-layer">
    <Toaster position="top-center" richColors className="toast-root" />
    <div className="auth-private">
      <Toaster
        id={cartM.ownerToasterId ?? "inactive-cart"}
        position="bottom-center"
        hotkey={["altKey", "shiftKey", "KeyT"]}
        mobileOffset={{ bottom: "calc(var(--bottom-nav-height) + 16px)" }}
        richColors
        className="toast-root"
      />
    </div>
  </div>
));

const App = () => {
  preconnect(IQOS_ORIGIN);
  prefetchDNS(IQOS_ORIGIN);

  useVh();

  useEffect(checkForAndroidUpdate, []);
  useEffect(() => watchAuth(authM, API_ORIGIN, IS_ANDROID), []);
  useEffect(() => {
    const stopWatchingOwner = reaction(
      () => authM.user?.id ?? null,
      (ownerId) => {
        cartM.setOwner(ownerId, sendOrder);
        ordersM.setOwner(ownerId);
      },
      { fireImmediately: true },
    );
    const stopWatchingOrders = reaction(
      () => cartM.recentOrderId,
      (id) => {
        if (id && cartM.ownerId === authM.user?.id) ordersM.orderCreated(id);
      },
    );
    void cartM.loadStore();
    window.addEventListener("storage", cartM.onStorageChange);
    return () => {
      stopWatchingOwner();
      stopWatchingOrders();
      ordersM.setOwner(null);
      window.removeEventListener("storage", cartM.onStorageChange);
    };
  }, []);

  return (
    <>
      <AuthContext value={authM}>
        <OrdersContext value={ordersM}>
          <Suspense fallback={<PageLoader />}>
            <AppRoutes />
          </Suspense>
        </OrdersContext>
      </AuthContext>
      <AppToaster />
    </>
  );
};

export default App;
