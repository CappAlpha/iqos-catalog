import type { PreferencesPlugin } from "@capacitor/preferences";

import { IS_CAPACITOR } from "@/shared/config/platform";

let modulePromise: Promise<{ Preferences: PreferencesPlugin }> | undefined;
const queues = new Map<string, Promise<void>>();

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
    const loadingPreferences = loadPreferencesModule();
    if (loadingPreferences) {
      const { Preferences } = await loadingPreferences;
      return Preferences.get({ key });
    }

    return { value: globalThis.window ? localStorage.getItem(key) : null };
  },

  async set(key: string, value: string): Promise<void> {
    const loadingPreferences = loadPreferencesModule();
    if (loadingPreferences) {
      const { Preferences } = await loadingPreferences;
      await Preferences.set({ key, value });
      return;
    }

    localStorage.setItem(key, value);
  },
};

export async function withCartLock<T>(
  key: string,
  operation: () => T | Promise<T>,
): Promise<T> {
  if (!IS_CAPACITOR && globalThis.navigator?.locks) {
    return navigator.locks.request(key, operation);
  }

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
