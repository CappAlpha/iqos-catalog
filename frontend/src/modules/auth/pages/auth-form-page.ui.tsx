import { observer } from "mobx-react-lite";
import { Navigate, useSearchParams } from "react-router";

import { ROUTES } from "@/shared/config/routes";
import { TransitionNavLink } from "@/shared/ui/TransitionNavLink";

import { useAuth } from "../features/model/auth-context";
import type { TCredentialAction } from "../features/model/types";
import { CredentialsForm } from "../features/ui/CredentialsForm.ui";
import { SessionNotice } from "../features/ui/SessionNotice.ui";
import {
  authFormRoute,
  authReturnRoute,
} from "../features/ui/return-route.util";

import s from "../features/ui/AuthPanel.module.scss";

export const AuthFormPage = observer(
  ({ action }: { action: TCredentialAction }) => {
    const [params] = useSearchParams();
    const auth = useAuth();
    const returnTo = authReturnRoute(params.get("returnTo"));
    const isRegistration = action === "register";
    const alternate = authFormRoute(
      isRegistration ? ROUTES.LOGIN : ROUTES.REGISTER,
      returnTo,
    );
    const canSubmit =
      auth.view.status !== "loading" && auth.view.status !== "logout-pending";

    if (auth.user) return <Navigate to={returnTo} replace />;

    return (
      <main className={s["auth-panel"]}>
        <div className={s["auth-panel__body"]}>
          <h1 className={s["auth-panel__title"]}>
            {isRegistration ? "Регистрация" : "Вход"}
          </h1>
          <SessionNotice />
          {canSubmit && (
            <>
              <CredentialsForm
                action={action}
                isSubmitting={auth.isSubmitting}
                onSubmit={auth.submit}
              />
              <TransitionNavLink to={alternate} replace>
                {isRegistration ? "Уже есть аккаунт? Войти" : "Создать аккаунт"}
              </TransitionNavLink>
            </>
          )}
        </div>
      </main>
    );
  },
);
