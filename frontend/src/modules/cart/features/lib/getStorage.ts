import type { PreferencesPlugin } from "@capacitor/preferences";

import { IS_ANDROID, IS_CAPACITOR } from "@/shared/config/platform";

import { CART_STORAGE_KEY } from "../model/constants";

let modulePromise: Promise<{ Preferences: PreferencesPlugin }> | undefined;
const queues = new Map<string, Promise<void>>();

const loadAndroidCart = (key: string) =>
  import.meta.env.MODE === "capacitor" && IS_ANDROID && key === CART_STORAGE_KEY
    ? import("./android-cart-storage")
    : undefined;

const loadPreferencesModule = () => {
  if (import.meta.env.MODE !== "capacitor" || !IS_CAPACITOR) {
    return undefined;
  }

  modulePromise ??= import("@capacitor/preferences").catch((error: unknown) => {
    modulePromise = undefined;
    throw error;
  });

  return modulePromise;
};

export const storage = {
  async get(key: string): Promise<{ value: string | null }> {
    const loadingAndroidCart = loadAndroidCart(key);
    if (loadingAndroidCart) {
      const { catalogCart } = await loadingAndroidCart;
      return catalogCart.get();
    }

    const loadingPreferences = loadPreferencesModule();
    if (loadingPreferences) {
      const { Preferences } = await loadingPreferences;
      return Preferences.get({ key });
    }

    return { value: globalThis.window ? localStorage.getItem(key) : null };
  },

  async set(key: string, value: string): Promise<void> {
    const loadingAndroidCart = loadAndroidCart(key);
    if (loadingAndroidCart) {
      const { catalogCart } = await loadingAndroidCart;
      return catalogCart.set({ value });
    }

    const loadingPreferences = loadPreferencesModule();
    if (loadingPreferences) {
      const { Preferences } = await loadingPreferences;
      await Preferences.set({ key, value });
      return;
    }

    localStorage.setItem(key, value);
  },
};

const getWebLocks = () => {
  const locks = globalThis.navigator?.locks;
  return typeof locks?.request === "function" ? locks : undefined;
};

export const supportsCheckoutLock = () =>
  IS_CAPACITOR || getWebLocks() !== undefined;

export async function withCartLock<T>(
  key: string,
  operation: () => T | Promise<T>,
): Promise<T> {
  const locks = IS_CAPACITOR ? undefined : getWebLocks();
  if (locks) return locks.request(key, operation);

  const pending = (queues.get(key) ?? Promise.resolve()).then(operation);
  const settled = pending.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, settled);
  try {
    return await pending;
  } finally {
    if (queues.get(key) === settled) queues.delete(key);
  }
}
