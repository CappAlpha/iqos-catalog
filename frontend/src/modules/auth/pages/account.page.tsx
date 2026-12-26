import { observer } from "mobx-react-lite";

import { CartHistory } from "@/modules/cart";
import { ROUTES } from "@/shared/config/routes";
import { Button } from "@/shared/ui/Button";

import { useAuth } from "../features/model/auth-context";
import { SessionNotice } from "../features/ui/SessionNotice.ui";

import s from "../features/ui/AuthPanel.module.scss";

const AccountPage = observer(() => {
  const auth = useAuth();
  const canSignIn =
    auth.view.status !== "loading" && auth.view.status !== "logout-pending";
  const logoutAll = () => {
    if (window.confirm("Выйти из аккаунта на всех устройствах?"))
      return auth.logout(true);
  };

  return (
    <main className={s["auth-panel"]}>
      <div className={s["auth-panel__body"]}>
        <h1 className={s["auth-panel__title"]}>Личный кабинет</h1>
        {auth.user ? (
          <div className={s["auth-panel__private"]}>
            <div className={s["auth-panel__body"]}>
              <p>
                Логин: <strong>{auth.user.username}</strong>
              </p>
              <div className={s["auth-panel__actions"]}>
                <Button onClick={() => auth.logout()}>
                  Выйти с этого устройства
                </Button>
                <Button color="outline" onClick={logoutAll}>
                  Выйти со всех устройств
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <SessionNotice />
            {canSignIn && (
              <div className={s["auth-panel__actions"]}>
                <Button to={ROUTES.LOGIN}>Войти</Button>
                <Button to={ROUTES.REGISTER} color="outline">
                  Зарегистрироваться
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {auth.user && <CartHistory />}
    </main>
  );
});

export default AccountPage;
