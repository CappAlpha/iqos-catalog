import type { PreferencesPlugin } from "@capacitor/preferences";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const preferences = vi.hoisted(() => ({
  get: vi.fn<PreferencesPlugin["get"]>(),
  set: vi.fn<PreferencesPlugin["set"]>(),
}));

vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    ...preferences,
    get then(): never {
      throw new Error("Capacitor Preferences was treated as a thenable");
    },
  },
}));

const local = {
  getItem: vi.fn<Storage["getItem"]>(),
  setItem: vi.fn<Storage["setItem"]>(),
};

describe("cart storage", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.stubGlobal("window", {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
      },
    });
    vi.stubGlobal("localStorage", local);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses localStorage in the web build even when the bridge is present", async () => {
    vi.stubEnv("MODE", "production");
    local.getItem.mockReturnValue("saved cart");
    const { storage } = await import("../../features/lib/getStorage");

    await expect(storage.get("cart")).resolves.toEqual({ value: "saved cart" });
    await storage.set("cart", "updated cart");

    expect(local.getItem).toHaveBeenCalledWith("cart");
    expect(local.setItem).toHaveBeenCalledWith("cart", "updated cart");
    expect(preferences.get).not.toHaveBeenCalled();
    expect(preferences.set).not.toHaveBeenCalled();
  });

  it("uses Preferences for reads and writes in the native app", async () => {
    vi.stubEnv("MODE", "capacitor");
    preferences.get.mockResolvedValueOnce({ value: "saved cart" });
    preferences.get.mockResolvedValueOnce({ value: "saved orders" });
    const { storage } = await import("../../features/lib/getStorage");

    await expect(
      Promise.all([storage.get("cart"), storage.get("orders")]),
    ).resolves.toEqual([{ value: "saved cart" }, { value: "saved orders" }]);
    await storage.set("cart", "updated cart");

    expect(preferences.get).toHaveBeenCalledWith({ key: "cart" });
    expect(preferences.get).toHaveBeenCalledWith({ key: "orders" });
    expect(preferences.set).toHaveBeenCalledWith({
      key: "cart",
      value: "updated cart",
    });
    expect(local.getItem).not.toHaveBeenCalled();
    expect(local.setItem).not.toHaveBeenCalled();
  });
});
