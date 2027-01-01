import { createBrowserRouter, RouterProvider } from "react-router";

import { IS_CAPACITOR } from "@/shared/config/platform";
import { navigationInstrumentation } from "@/shared/lib/navigationInstrumentation";
import { PageLoader } from "@/shared/ui/PageLoader";

import { AppHeader } from "../layout/AppHeader";
import { AppLayout } from "../layout/AppLayout";
import { lazyRouteChildren } from "./routeConfig";
import { ErrorPage } from "./ui/ErrorPage";
import { NotFoundPage } from "./ui/NotFoundPage";

const basename = IS_CAPACITOR ? "/" : import.meta.env.BASE_URL;

const router = createBrowserRouter(
  [
    {
      element: <AppLayout />,
      errorElement: <ErrorPage />,
      hydrateFallbackElement: (
        <>
          <AppHeader />
          <PageLoader />
        </>
      ),
      children: [
        ...lazyRouteChildren(),
        {
          path: "*",
          element: <NotFoundPage />,
        },
      ],
    },
  ],
  { basename, instrumentations: [navigationInstrumentation] },
);

export const AppRoutes = () => <RouterProvider router={router} />;
