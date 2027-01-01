import { zodResolver } from "@hookform/resolvers/zod";
import { useCallback, useId, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useForm, type UseFormRegisterReturn } from "react-hook-form";

import { Button } from "@/shared/ui/Button";

import { credentialsSchema } from "../model/credentials.util";
import type {
  ICredentials,
  TCredentialAction,
  TCredentialResult,
} from "../model/types";
import { credentialError } from "./auth-message.util";
import { resetCredentialsOnPageHide } from "./credentials-page-hide.util";
import { PasswordInput } from "./password-input.ui";

import s from "./AuthPanel.module.scss";

interface ICredentialsFormProps {
  action: TCredentialAction;
  isSubmitting: boolean;
  onSubmit: (
    action: TCredentialAction,
    credentials: ICredentials,
  ) => Promise<TCredentialResult>;
}

interface ICredentialFieldProps {
  label: string;
  field: UseFormRegisterReturn;
  autoComplete: "username" | "new-password" | "current-password";
  readOnly: boolean;
  error: string | undefined;
  hint?: string | undefined;
  visibility?: { isVisible: boolean; onToggle: () => void };
}

const CredentialField = ({
  label,
  field,
  autoComplete,
  readOnly,
  error,
  hint,
  visibility,
}: ICredentialFieldProps) => {
  const id = useId();
  const message = error ?? hint;
  const messageId = `${id}-message`;
  const input = {
    ...field,
    id,
    autoComplete,
    autoCapitalize: "none",
    spellCheck: false,
    required: true,
    readOnly,
    "aria-invalid": Boolean(error),
    "aria-describedby": message ? messageId : undefined,
  };

  return (
    <div className={s["auth-panel__field"]}>
      <label htmlFor={id}>{label}</label>
      {visibility ? (
        <PasswordInput {...input} {...visibility} />
      ) : (
        <input {...input} />
      )}
      {message && (
        <p
          id={messageId}
          className={error ? s["auth-panel__error"] : s["auth-panel__hint"]}
          role={error ? "alert" : undefined}
        >
          {message}
        </p>
      )}
    </div>
  );
};

const HiddenPasswords = { password: false, confirmation: false };

export const CredentialsForm = ({
  action,
  isSubmitting,
  onSubmit,
}: ICredentialsFormProps) => {
  const isRegistration = action === "register";
  const [visible, setVisible] = useState(HiddenPasswords);
  const resolver = useMemo(
    () => zodResolver(credentialsSchema(action)),
    [action],
  );
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, touchedFields, isSubmitted },
  } = useForm({ resolver, mode: "onTouched" });

  const visibility = (name: keyof typeof HiddenPasswords) => ({
    isVisible: visible[name],
    onToggle: () =>
      setVisible((previous) => ({ ...previous, [name]: !previous[name] })),
  });
  const checkConfirmation =
    isRegistration && (touchedFields.confirmation || isSubmitted);
  const passwordHint = isRegistration
    ? "15–128 символов. Восстановление пароля недоступно."
    : undefined;

  const clearForm = useCallback(() => {
    // React Compiler can reuse the registered inputs without reattaching their refs.
    reset(
      { username: "", password: "", confirmation: "" },
      { keepFieldsRef: true },
    );
    setVisible(HiddenPasswords);
  }, [reset]);

  const bindForm = useCallback(
    (form: HTMLFormElement | null) => {
      if (!form) return;

      return resetCredentialsOnPageHide(form, () => {
        // The browser can freeze the page before React commits a queued update.
        // eslint-disable-next-line @eslint-react/dom-no-flush-sync
        flushSync(clearForm);
      });
    },
    [clearForm],
  );

  const submit = handleSubmit(async (credentials, event) => {
    if (isSubmitting) return;

    const result = await onSubmit(action, credentials);
    if (event?.target instanceof HTMLFormElement && !event.target.isConnected)
      return;

    if (result.status === "success" || result.registered) clearForm();
    if (result.status === "failure") {
      const message = credentialError(
        result.error,
        result.registered,
        isRegistration,
      );
      const isUsernameTaken =
        !result.registered && result.error.code === "REGISTRATION_UNAVAILABLE";
      setError(
        isUsernameTaken ? "username" : "root",
        { message },
        { shouldFocus: isUsernameTaken },
      );
    }
  });

  return (
    <form
      ref={bindForm}
      className={s["auth-panel__form"]}
      onSubmit={submit}
      method="post"
      noValidate
    >
      <CredentialField
        label="Логин"
        field={register("username")}
        autoComplete="username"
        readOnly={isSubmitting}
        error={errors.username?.message}
      />
      <CredentialField
        label="Пароль"
        field={register("password", {
          deps: checkConfirmation ? ["confirmation"] : [],
        })}
        autoComplete={isRegistration ? "new-password" : "current-password"}
        readOnly={isSubmitting}
        error={errors.password?.message}
        hint={passwordHint}
        visibility={visibility("password")}
      />
      {isRegistration && (
        <CredentialField
          label="Повторите пароль"
          field={register("confirmation")}
          autoComplete="new-password"
          readOnly={isSubmitting}
          error={errors.confirmation?.message}
          visibility={visibility("confirmation")}
        />
      )}
      {errors.root?.message && (
        <p className={s["auth-panel__error"]} role="alert">
          {errors.root.message}
        </p>
      )}
      <Button type="submit" loading={isSubmitting}>
        {isRegistration ? "Зарегистрироваться" : "Войти"}
      </Button>
    </form>
  );
};
