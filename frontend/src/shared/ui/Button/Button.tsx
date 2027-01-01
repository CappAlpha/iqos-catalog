import clsx from "clsx";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";

import { TransitionNavLink } from "../TransitionNavLink";

import s from "./Button.module.scss";

type TButtonMouseHandler = (
  event?: ReactMouseEvent<HTMLButtonElement> | MouseEvent,
) => void;

interface IButtonProps {
  "aria-label"?: string;
  color?: "transparent" | "outline" | "error";
  noPadding?: boolean;
  onClick?: TButtonMouseHandler | undefined;
  onMouseDown?: TButtonMouseHandler;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  loading?: boolean;
  href?: string;
  to?: string;
  targetBlank?: boolean;
  type?: "button" | "submit";
}

export const Button = ({
  "aria-label": ariaLabel,
  color,
  noPadding,
  onClick,
  onMouseDown,
  children,
  className,
  disabled,
  loading,
  href,
  to,
  targetBlank,
  type,
}: IButtonProps) => {
  const rootClassName = clsx(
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
        className={rootClassName}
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
      <TransitionNavLink
        aria-label={ariaLabel}
        className={rootClassName}
        to={to}
      >
        {children}
      </TransitionNavLink>
    );
  }

  return (
    <button
      type={type}
      aria-label={ariaLabel}
      className={rootClassName}
      onClick={onClick}
      onMouseDown={onMouseDown}
      disabled={disabled || loading}
    >
      {children}
    </button>
  );
};
