import type { PreferencesPlugin } from "@capacitor/preferences";

import { IS_CAPACITOR } from "@/shared/config/platform";

let preferencesPromise: Promise<PreferencesPlugin> | undefined;

const getPreferences = () => {
  if (import.meta.env.MODE !== "capacitor" || !IS_CAPACITOR) {
    return undefined;
  }

  preferencesPromise ??= import("@capacitor/preferences")
    .then(({ Preferences }) => Preferences)
    .catch((error: unknown) => {
      preferencesPromise = undefined;
      throw error;
    });

  return preferencesPromise;
};

export const storage = {
  async get(key: string): Promise<{ value: string | null }> {
    const loadingPreferences = getPreferences();
    const preferences = loadingPreferences
      ? await loadingPreferences
      : undefined;
    if (preferences) return preferences.get({ key });

    return { value: globalThis.window ? localStorage.getItem(key) : null };
  },

  async set(key: string, value: string): Promise<void> {
    const loadingPreferences = getPreferences();
    const preferences = loadingPreferences
      ? await loadingPreferences
      : undefined;
    if (preferences) {
      await preferences.set({ key, value });
      return;
    }

    if (globalThis.window) {
      localStorage.setItem(key, value);
    }
  },
};
