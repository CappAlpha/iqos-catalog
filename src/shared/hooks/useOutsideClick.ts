import { type RefObject, useEffect } from "react";

export const useOutsideClick = (
  onClickOutside: (e?: MouseEvent) => void,
  ref: RefObject<HTMLDivElement | null>,
) => {
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;

      if (ref.current && !ref.current.contains(target)) {
        onClickOutside(e);
      }
    };

    document.addEventListener("click", handleClickOutside, true);
    return () =>
      document.removeEventListener("click", handleClickOutside, true);
  }, [ref, onClickOutside]);
};
