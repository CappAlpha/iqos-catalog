import type { ComponentPropsWithRef } from "react";

import s from "./AuthPanel.module.scss";

interface IPasswordInputProps extends Omit<
  ComponentPropsWithRef<"input">,
  "type" | "onToggle"
> {
  isVisible: boolean;
  onToggle: () => void;
}

export const PasswordInput = ({
  isVisible,
  onToggle,
  ...inputProps
}: IPasswordInputProps) => {
  const action = isVisible ? "Скрыть" : "Показать";
  const field = inputProps.name === "confirmation" ? "повтор пароля" : "пароль";

  return (
    <div className={s["auth-panel__password"]}>
      <input {...inputProps} type={isVisible ? "text" : "password"} />
      <button
        type="button"
        className={s["auth-panel__password-toggle"]}
        aria-label={`${action} ${field}`}
        aria-controls={inputProps.id}
        disabled={inputProps.disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onToggle}
      >
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {isVisible ? (
            <>
              <path d="M3 3l18 18M10 10a3 3 0 0 0 4 4" />
              <path d="M6.5 6.5Q3.5 9 2 12s3.5 7 10 7q3 0 5.5-1.5" />
              <path d="M10 5.2Q11 5 12 5c6.5 0 10 7 10 7s-.6 1.2-2 2.8" />
            </>
          ) : (
            <>
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
              <circle cx="12" cy="12" r="3" />
            </>
          )}
        </svg>
      </button>
    </div>
  );
};
