import clsx from "clsx";
import { useSyncExternalStore } from "react";

import ChevronDownIcon from "@/assets/icons/catalog/chevron-down.svg?react";

import s from "./ScrollToTop.module.scss";

interface IScrollToTopProps {
  className?: string;
}

const SCROLL_THRESHOLD_PX = 320;

const subscribeToScroll = (onScroll: () => void) => {
  window.addEventListener("scroll", onScroll, { passive: true });
  return () => window.removeEventListener("scroll", onScroll);
};

const hasReachedScrollThreshold = () => window.scrollY >= SCROLL_THRESHOLD_PX;

const scrollToTop = () => {
  const { matches: reduceMotion } = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  );
  window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
};

export const ScrollToTop = ({ className }: IScrollToTopProps) => {
  const isVisible = useSyncExternalStore(
    subscribeToScroll,
    hasReachedScrollThreshold,
  );

  if (!isVisible) return null;

  return (
    <button
      type="button"
      className={clsx(s.root, className)}
      aria-label="Прокрутить наверх"
      onClick={scrollToTop}
    >
      <ChevronDownIcon />
    </button>
  );
};
