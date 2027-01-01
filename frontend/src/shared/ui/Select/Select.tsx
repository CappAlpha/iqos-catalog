import clsx from "clsx";
import { useState, useRef, type ReactNode } from "react";

import { useEscapeKey } from "@/shared/hooks/useEscapeKey";
import { useOutsideClick } from "@/shared/hooks/useOutsideClick";

import s from "./Select.module.scss";

export interface ISelectOption<T> {
  id: T;
  label: string;
}

type TPlacement = "bottom" | "top";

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
  placement?: TPlacement;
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
  const [openPlacement, setOpenPlacement] = useState<TPlacement | null>(null);
  const selectRef = useRef<HTMLDivElement>(null);
  const isOpen = openPlacement === placement;
  const selectedOption = options.find((option) => option.id === value);

  if (openPlacement !== null && openPlacement !== placement) {
    // Keep the menu closed when the placement switches back.
    setOpenPlacement(null);
  }

  const closeMenu = () => setOpenPlacement(null);

  useOutsideClick(closeMenu, selectRef, isOpen);
  useEscapeKey(closeMenu, isOpen);

  const toggleMenu = () => {
    if (disabled) return;
    setOpenPlacement((currentPlacement) =>
      currentPlacement === placement ? null : placement,
    );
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
      {renderTrigger({ selectedOption, isOpen, disabled, toggle: toggleMenu })}
      <ul
        key={placement}
        className={clsx(s.options, isOpen && s.open, menuClassName)}
        role="listbox"
        inert={!isOpen}
      >
        {options.map(({ id, label }) => {
          const isSelected = id === value;

          return (
            <li key={id}>
              <button
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={disabled}
                className={clsx(s.option, isSelected && s.selected)}
                onClick={() => handleSelect(id)}
              >
                {label}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
