import { useState, useTransition } from "react";

import type { IProductGroup } from "../model/types";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface ISelection {
  selectedId: string | null;
  pending: { variantId: string } | null;
}

export const useVariantTransition = (variants: IProductGroup["variants"]) => {
  const [selection, setSelection] = useState<ISelection>(() => ({
    selectedId: variants[0]?.variantId ?? null,
    pending: null,
  }));
  const [, startTransition] = useTransition();

  const pending = selection.pending;
  const isPending =
    pending !== null &&
    variants.some(({ variantId }) => variantId === pending.variantId);
  const selectedProduct = variants.find(
    ({ variantId }) => variantId === selection.selectedId,
  );
  const selectedId = selectedProduct?.variantId ?? null;

  if (selectedId !== selection.selectedId || (pending && !isPending)) {
    setSelection({ selectedId, pending: isPending ? pending : null });
  }

  const handleSelect = (variantId: string) => {
    if (variantId === selectedId || isPending) return;

    const request = { variantId };
    setSelection({ selectedId, pending: request });
    startTransition(async () => {
      await delay(400);
      startTransition(() => {
        setSelection((current) =>
          current.pending === request
            ? { selectedId: variantId, pending: null }
            : current,
        );
      });
    });
  };

  return { selectedProduct, selectedId, isPending, handleSelect };
};
