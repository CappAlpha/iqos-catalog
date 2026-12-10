import { useState, useTransition } from "react";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const useVariantTransition = () => {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [isPending, startTransition] = useTransition();

  const handleSelect = (idx: number) => {
    if (idx === selectedIdx) return;

    startTransition(async () => {
      await delay(400);

      setSelectedIdx(idx);
    });
  };

  return { selectedIdx, isPending, handleSelect };
};
