import { useState, useTransition } from "react";

import type { IProductGroup } from "../model/types";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const useVariantTransition = (
  variants: IProductGroup["variants"],
  explicitId: string | undefined,
  onSelect: (variantId: string) => void,
) => {
  const [initialId] = useState(() => variants[0]?.variantId);
  const [pending, setPending] = useState<{ variantId: string } | null>(null);
  const [, startTransition] = useTransition();

  const desiredId = explicitId ?? initialId;
  const selectedProduct = variants.find(
    ({ variantId }) => variantId === desiredId,
  );
  const selectedId = selectedProduct?.variantId ?? null;
  const isPending = pending !== null && pending.variantId === selectedId;
  if (pending && !isPending) setPending(null);

  const handleSelect = (variantId: string) => {
    if (variantId === selectedId || isPending) return;

    const request = { variantId };
    onSelect(variantId);
    setPending(request);
    startTransition(async () => {
      await delay(400);
      startTransition(() => {
        setPending((current) => (current === request ? null : current));
      });
    });
  };

  return { selectedProduct, selectedId, isPending, handleSelect };
};
