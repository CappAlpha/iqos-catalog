import clsx from "clsx";
import type { ChangeEvent, ReactNode } from "react";

import s from "./Checkbox.module.scss";

interface ICheckboxProps {
  checked: boolean;
  onChange: (checked: boolean, event: ChangeEvent<HTMLInputElement>) => void;

  label?: ReactNode;
  id?: string;
  name?: string;
  disabled?: boolean;
  className?: string;
}

export const Checkbox = ({
  checked,
  onChange,
  label,
  id,
  name,
  disabled,
  className,
}: ICheckboxProps) => {
  const rootClassName = clsx(s.root, disabled && s.disabled, className);

  return (
    <label className={rootClassName}>
      <input
        className={s.input}
        id={id}
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked, event)}
        type="checkbox"
      />
      <span className={s.box} aria-hidden="true" />
      {label && <span className={s.label}>{label}</span>}
    </label>
  );
};
