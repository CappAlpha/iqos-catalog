import { useEffect, useEffectEvent } from "react";

export const useEscapeKey = (
  onEscape: (event: KeyboardEvent) => void,
  enabled = true,
) => {
  const handleEscape = useEffectEvent(onEscape);

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleEscape(event);
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [enabled]);
};
