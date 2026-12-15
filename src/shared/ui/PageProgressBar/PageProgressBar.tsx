import { BProgress } from "@bprogress/core";
import { useEffect } from "react";
import type { Navigation } from "react-router";

BProgress.configure({
  showSpinner: false,
  speed: 350,
  trickleSpeed: 150,
  minimum: 0.05,
});

export const PageProgressBar = ({ state }: Pick<Navigation, "state">) => {
  const isNavigating = state !== "idle";

  useEffect(() => {
    if (!isNavigating) {
      // The initial progress bar starts in main.tsx before React mounts.
      BProgress.done();
      return;
    }

    BProgress.start();
    return () => {
      BProgress.done();
    };
  }, [isNavigating]);

  return null;
};
