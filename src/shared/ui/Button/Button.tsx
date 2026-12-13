import clsx from "clsx";
import { type ReactNode } from "react";

import { TransitionNavLink } from "../TransitionNavLink";

import s from "./Button.module.scss";

interface IButtonProps {
  "aria-label"?: string;
  color?: "transparent" | "outline" | "error";
  noPadding?: boolean;
  onClick?:
    | ((event?: React.MouseEvent<HTMLButtonElement> | MouseEvent) => void)
    | undefined;
  onMouseDown?: (
    event?: React.MouseEvent<HTMLButtonElement> | MouseEvent,
  ) => void;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  loading?: boolean;
  href?: string;
  to?: string;
  targetBlank?: boolean;
}

export const Button = ({
  "aria-label": ariaLabel,
  color,
  noPadding = false,
  onClick,
  onMouseDown,
  children,
  className,
  disabled,
  loading,
  href,
  to,
  targetBlank = false,
}: IButtonProps) => {
  const styles = clsx(
    s.root,
    color && s[`color_${color}`],
    noPadding && s.noPadding,
    className,
    loading && s.loading,
    disabled && s.disabled,
  );

  if (href) {
    return (
      <a
        aria-label={ariaLabel}
        className={styles}
        href={href}
        target={targetBlank ? "_blank" : undefined}
        rel={targetBlank ? "noopener noreferrer" : undefined}
      >
        {children}
      </a>
    );
  }

  if (to) {
    return (
      <TransitionNavLink aria-label={ariaLabel} className={styles} to={to}>
        {children}
      </TransitionNavLink>
    );
  }

  return (
    <button
      aria-label={ariaLabel}
      className={styles}
      onClick={onClick}
      onMouseDown={onMouseDown}
      disabled={disabled || loading}
    >
      {children}
    </button>
  );
};
