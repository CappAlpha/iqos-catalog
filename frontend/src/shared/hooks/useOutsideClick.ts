import { type RefObject, useEffect, useEffectEvent } from "react";

export const useOutsideClick = (
  onClickOutside: (event: MouseEvent) => void,
  ref: RefObject<HTMLDivElement | null>,
  enabled = true,
) => {
  const handleOutsideClick = useEffectEvent(onClickOutside);

  useEffect(() => {
    if (!enabled) return;

    const handleClick = (event: MouseEvent) => {
      const element = ref.current;
      const target = event.target as Node | null;

      if (element && !element.contains(target)) {
        handleOutsideClick(event);
      }
    };

    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [enabled, ref]);
};
