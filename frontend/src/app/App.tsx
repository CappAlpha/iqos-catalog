import { reaction } from "mobx";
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
import { watchCatalog } from "@/modules/catalog";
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

const App = () => {
  preconnect(IQOS_ORIGIN);
  prefetchDNS(IQOS_ORIGIN);

  useVh();

  useEffect(checkForAndroidUpdate, []);
  useEffect(() => watchAuth(authM, API_ORIGIN, IS_ANDROID), []);
  useEffect(() => {
    const unsubscribe = watchCatalog(cartM.syncCatalogAndNotify);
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
      unsubscribe();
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
      <div className="toast-layer">
        <Toaster position="top-center" richColors className="toast-root" />
      </div>
    </>
  );
};

export default App;
