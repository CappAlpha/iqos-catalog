import { registerPlugin } from "@capacitor/core";

interface ICatalogCartPlugin {
  get(): Promise<{ value: string | null }>;
  set(options: { value: string }): Promise<void>;
}

export const catalogCart = registerPlugin<ICatalogCartPlugin>("CatalogCart");
