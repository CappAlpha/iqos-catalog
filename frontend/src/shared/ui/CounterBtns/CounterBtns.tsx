import clsx from "clsx";

import { Button } from "../Button";

import s from "./CounterBtns.module.scss";

interface ICounterBtnsProps {
  quantity: number;
  isDecLoading: boolean;
  isIncLoading: boolean;
  isCountChanged: boolean;
  onDecrease: () => void;
  onIncrease: () => void;
  disabled?: boolean;
  isIncreaseDisabled?: boolean;
  className?: string;
}

export const CounterBtns = ({
  quantity,
  isDecLoading,
  isIncLoading,
  isCountChanged,
  onDecrease,
  onIncrease,
  disabled = false,
  isIncreaseDisabled = false,
  className,
}: ICounterBtnsProps) => {
  const quantityClassName = clsx(
    s.quantity,
    isCountChanged && s.updatingText,
    disabled && s.disabledText,
  );

  return (
    <div className={clsx(s.root, className)}>
      <Button
        className={s.counterBtn}
        noPadding
        onClick={onDecrease}
        disabled={disabled}
        loading={isDecLoading}
      >
        &#8722;
      </Button>

      <span className={quantityClassName}>{quantity}</span>

      <Button
        className={s.counterBtn}
        noPadding
        onClick={onIncrease}
        disabled={disabled || isIncreaseDisabled}
        loading={isIncLoading}
      >
        &#43;
      </Button>
    </div>
  );
};
