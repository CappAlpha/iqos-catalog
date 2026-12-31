import { observer } from "mobx-react-lite";

import { ROUTES } from "@/shared/config/routes";
import { Button } from "@/shared/ui/Button";

import { useAuth } from "../model/auth-context";

import s from "./AuthPanel.module.scss";

export const SessionNotice = observer(() => {
  const auth = useAuth();
  const { view } = auth;

  switch (view.status) {
    case "loading":
      return <p role="status">Проверяем сессию…</p>;
    case "restore-required":
      return (
        <div className={s["auth-panel__actions"]}>
          <p role="status">Подтвердите восстановление сохранённого входа.</p>
          <Button onClick={() => auth.restore(view)}>Восстановить вход</Button>
        </div>
      );
    case "unavailable":
      return (
        <div className={s["auth-panel__actions"]}>
          <p role="status">Не удалось проверить сессию.</p>
          <Button onClick={() => auth.reconcile(true)}>
            Повторить проверку
          </Button>
        </div>
      );
    case "logout-pending":
      return (
        <div className={s["auth-panel__actions"]}>
          <p role="status">
            Выход с устройства не подтверждён. Повторите после восстановления
            связи.
          </p>
          {view.isStored === false && (
            <p>
              Не удалось сохранить отметку о выходе. Завершите выход на этой
              странице, когда восстановится связь.
            </p>
          )}
          {auth.allUnconfirmed && (
            <p>
              Для выхода со всех устройств войдите снова и повторите действие.
            </p>
          )}
          <Button
            loading={auth.isSubmitting}
            onClick={() => auth.finishLogout(view)}
          >
            Завершить выход
          </Button>
        </div>
      );
    case "expired":
      return <p role="status">Сессия завершилась. Войдите снова.</p>;
    case "blocked":
      return (
        <p role="status">Сессию не удалось восстановить. Войдите снова.</p>
      );
    case "guest":
      return auth.allUnconfirmed ? (
        <p role="status">
          Выход со всех устройств не подтверждён. Войдите снова и повторите
          действие.
        </p>
      ) : null;
    case "active":
      return <Button to={ROUTES.ACCOUNT}>Личный кабинет</Button>;
  }
});
