import clsx from "clsx";
import { useState, useRef, type ReactNode } from "react";

import { useEscapeKey } from "@/shared/hooks/useEscapeKey";
import { useOutsideClick } from "@/shared/hooks/useOutsideClick";

import s from "./Select.module.scss";

export interface ISelectOption<T> {
  id: T;
  label: string;
}

interface ISelectProps<T> {
  value: T;
  options: ISelectOption<T>[];
  onChange: (value: T) => void;
  renderTrigger: (props: {
    selectedOption: ISelectOption<T> | undefined;
    isOpen: boolean;
    disabled: boolean;
    toggle: () => void;
  }) => ReactNode;
  disabled?: boolean;
  className?: string;
  menuClassName?: string | undefined;
  placement?: "bottom" | "top";
}

export const Select = <T extends string | number>({
  value,
  options,
  onChange,
  renderTrigger,
  disabled = false,
  className,
  menuClassName,
  placement = "bottom",
}: ISelectProps<T>) => {
  const [isOpen, setIsOpen] = useState(false);
  const [previousPlacement, setPreviousPlacement] = useState(placement);
  const selectRef = useRef<HTMLDivElement>(null);
  const selectedOption = options.find((option) => option.id === value);

  if (placement !== previousPlacement) {
    setPreviousPlacement(placement);
    setIsOpen(false);
  }

  const closeMenu = () => setIsOpen(false);

  useOutsideClick(closeMenu, selectRef, isOpen);
  useEscapeKey(closeMenu, isOpen);

  const toggle = () => {
    if (!disabled) setIsOpen((open) => !open);
  };

  const handleSelect = (optionId: T) => {
    if (disabled) return;
    onChange(optionId);
    closeMenu();
  };

  return (
    <div
      ref={selectRef}
      className={clsx(s.root, placement === "top" && s.openUp, className)}
    >
      {renderTrigger({ selectedOption, isOpen, disabled, toggle })}
      <ul
        key={placement}
        className={clsx(s.options, isOpen && s.open, menuClassName)}
        role="listbox"
        inert={!isOpen}
      >
        {options.map(({ id, label }) => (
          <li key={id}>
            <button
              type="button"
              role="option"
              aria-selected={id === value}
              disabled={disabled}
              className={clsx(s.option, id === value && s.selected)}
              onClick={() => handleSelect(id)}
            >
              {label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};
