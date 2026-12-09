import { ViewTransition } from "react";
import { Outlet, useLocation, useNavigation } from "react-router";

import { PageLoader } from "@/shared/ui/PageLoader";
import { PageProgressBar } from "@/shared/ui/PageProgressBar";
import { ScrollToTop } from "@/shared/ui/ScrollToTop";

import { AppHeader } from "../AppHeader";

import s from "./AppLayout.module.scss";

const suppressRootFade = () => {
  const { classList } = document.documentElement;
  classList.add("route-transition-active");
  return () => classList.remove("route-transition-active");
};

export const AppLayout = () => {
  const { pathname } = useLocation();
  const { state } = useNavigation();
  const isNavigating = state === "loading" || state === "submitting";

  return (
    <div className={s.root}>
      <PageProgressBar state={state} />
      <AppHeader />
      <ViewTransition
        key={pathname}
        name="route"
        enter="none"
        exit="none"
        update="none"
        onShare={suppressRootFade}
      >
        <div className={s.route} inert={isNavigating}>
          <Outlet />
        </div>
      </ViewTransition>
      {!isNavigating && <ScrollToTop className={s.scrollToTop} />}
      {isNavigating && <PageLoader />}
    </div>
  );
};
