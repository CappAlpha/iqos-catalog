import type { PreferencesPlugin } from "@capacitor/preferences";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CART_STORAGE_KEY } from "../../features/model/constants";

const nativeCart = vi.hoisted(() => ({
  get: vi.fn<() => Promise<{ value: string | null }>>(),
  set: vi.fn<(options: { value: string }) => Promise<void>>(),
}));

const preferences = vi.hoisted(() => ({
  get: vi.fn<PreferencesPlugin["get"]>(),
  set: vi.fn<PreferencesPlugin["set"]>(),
}));

vi.mock("@capacitor/core", () => ({
  registerPlugin: (name: string) => {
    if (name !== "CatalogCart") throw new Error(`Unexpected plugin ${name}`);
    return nativeCart;
  },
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

    await expect(storage.get(CART_STORAGE_KEY)).resolves.toEqual({
      value: "saved cart",
    });
    await storage.set(CART_STORAGE_KEY, "updated cart");

    expect(local.getItem).toHaveBeenCalledWith(CART_STORAGE_KEY);
    expect(local.setItem).toHaveBeenCalledWith(
      CART_STORAGE_KEY,
      "updated cart",
    );
    expect(preferences.get).not.toHaveBeenCalled();
    expect(preferences.set).not.toHaveBeenCalled();
    expect(nativeCart.get).not.toHaveBeenCalled();
    expect(nativeCart.set).not.toHaveBeenCalled();
  });

  it("читает корзину через мост Android и передаёт ошибку записи", async () => {
    vi.stubEnv("MODE", "capacitor");
    nativeCart.get.mockResolvedValue({ value: "saved cart" });
    nativeCart.set.mockRejectedValue(new Error("disk write failed"));
    const { storage } = await import("../../features/lib/getStorage");

    await expect(storage.get(CART_STORAGE_KEY)).resolves.toEqual({
      value: "saved cart",
    });
    await expect(storage.set(CART_STORAGE_KEY, "updated cart")).rejects.toThrow(
      "disk write failed",
    );

    expect(nativeCart.set).toHaveBeenCalledExactlyOnceWith({
      value: "updated cart",
    });
    expect(preferences.get).not.toHaveBeenCalled();
    expect(preferences.set).not.toHaveBeenCalled();
    expect(local.getItem).not.toHaveBeenCalled();
    expect(local.setItem).not.toHaveBeenCalled();
  });

  it("сохраняет чтение и запись через Preferences на iOS", async () => {
    vi.stubEnv("MODE", "capacitor");
    vi.stubGlobal("window", {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "ios",
      },
    });
    preferences.get.mockResolvedValueOnce({ value: "saved cart" });
    preferences.get.mockResolvedValueOnce({ value: "saved orders" });
    const { storage } = await import("../../features/lib/getStorage");

    await expect(
      Promise.all([storage.get(CART_STORAGE_KEY), storage.get("orders")]),
    ).resolves.toEqual([{ value: "saved cart" }, { value: "saved orders" }]);
    await storage.set(CART_STORAGE_KEY, "updated cart");

    expect(preferences.get).toHaveBeenCalledWith({ key: CART_STORAGE_KEY });
    expect(preferences.get).toHaveBeenCalledWith({ key: "orders" });
    expect(preferences.set).toHaveBeenCalledWith({
      key: CART_STORAGE_KEY,
      value: "updated cart",
    });
    expect(local.getItem).not.toHaveBeenCalled();
    expect(local.setItem).not.toHaveBeenCalled();
    expect(nativeCart.get).not.toHaveBeenCalled();
    expect(nativeCart.set).not.toHaveBeenCalled();
  });
});
