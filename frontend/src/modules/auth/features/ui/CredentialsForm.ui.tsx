import { useCallback, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/shared/ui/Button";

import { validateCredentials } from "../model/credentials.util";
import type {
  ICredentials,
  TCredentialAction,
  TCredentialResult,
} from "../model/types";
import { credentialError } from "./auth-message.util";
import { resetCredentialsOnPageHide } from "./credentials-page-hide.util";

import s from "./AuthPanel.module.scss";

interface ICredentialsFormProps {
  action: TCredentialAction;
  isSubmitting: boolean;
  onSubmit: (
    action: TCredentialAction,
    credentials: ICredentials,
  ) => Promise<TCredentialResult>;
}

const formValue = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

export const CredentialsForm = ({
  action,
  isSubmitting,
  onSubmit,
}: ICredentialsFormProps) => {
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const isRegistration = action === "register";
  const passwordType = showPassword ? "text" : "password";
  const autoComplete = isRegistration ? "new-password" : "current-password";

  const bindForm = useCallback((form: HTMLFormElement | null) => {
    if (!form) return;

    return resetCredentialsOnPageHide(form, () => {
      // The browser can freeze the page before React commits a queued update.
      // eslint-disable-next-line @eslint-react/dom-no-flush-sync
      flushSync(() => setShowPassword(false));
    });
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const credentials = {
      username: formValue(fields, "username").trim(),
      password: formValue(fields, "password"),
    };
    const validation = validateCredentials(
      action,
      credentials,
      formValue(fields, "confirmation"),
    );
    setMessage(validation);
    if (validation) return;

    const result = await onSubmit(action, credentials);
    if (!form.isConnected) return;
    if (result.status === "success" || result.registered) form.reset();
    if (result.status === "failure")
      setMessage(
        credentialError(result.error, result.registered, isRegistration),
      );
  };

  return (
    <form
      ref={bindForm}
      className={s["auth-panel__form"]}
      onSubmit={submit}
      method="post"
    >
      {isRegistration && (
        <p id="registration-help">
          Логин — 3–32 латинских буквы, цифры или знаки _, . и -. Пароль —
          15–128 символов. Восстановление пароля недоступно.
        </p>
      )}
      <label className={s["auth-panel__field"]}>
        Логин
        <input
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={isRegistration ? "registration-help" : undefined}
          required
          readOnly={isSubmitting}
        />
      </label>
      <label className={s["auth-panel__field"]}>
        Пароль
        <input
          name="password"
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          type={passwordType}
          required
          readOnly={isSubmitting}
        />
      </label>
      {isRegistration && (
        <label className={s["auth-panel__field"]}>
          Повторите пароль
          <input
            name="confirmation"
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
            type={passwordType}
            required
            readOnly={isSubmitting}
          />
        </label>
      )}
      {message && (
        <p className={s["auth-panel__error"]} role="alert">
          {message}
        </p>
      )}
      <div className={s["auth-panel__actions"]}>
        <Button type="submit" loading={isSubmitting}>
          {isRegistration ? "Зарегистрироваться" : "Войти"}
        </Button>
        <Button
          color="outline"
          type="button"
          onClick={() => setShowPassword(!showPassword)}
        >
          {showPassword ? "Скрыть пароль" : "Показать пароль"}
        </Button>
      </div>
    </form>
  );
};
