import { observable, runInAction } from "mobx";
import type { ClientInstrumentation } from "react-router";

const pendingNavigation = observable.box<symbol | undefined>(undefined);

export const isNavigationPending = () => pendingNavigation.get() !== undefined;

export const navigationInstrumentation: ClientInstrumentation = {
  router(router) {
    router.instrument({
      async navigate(callNavigate) {
        const navigation = Symbol();
        runInAction(() => pendingNavigation.set(navigation));

        try {
          await callNavigate();
        } finally {
          if (pendingNavigation.get() === navigation) {
            runInAction(() => pendingNavigation.set(undefined));
          }
        }
      },
    });
  },
};
