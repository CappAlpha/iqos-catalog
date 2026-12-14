import type { PreferencesPlugin } from "@capacitor/preferences";

import { IS_CAPACITOR } from "@/shared/config/platform";

let modulePromise: Promise<{ Preferences: PreferencesPlugin }> | undefined;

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

    if (globalThis.window) {
      localStorage.setItem(key, value);
    }
  },
};
