import { beforeEach, describe, expect, it, vi } from "vitest";

import { createNativeChannel } from "../../features/api/native-auth-channel";

const nativeExchange = vi.hoisted(() => vi.fn());

vi.mock("@capacitor/core", () => ({
  Capacitor: { isPluginAvailable: () => true },
  registerPlugin: () => ({ exchange: nativeExchange }),
}));

const ORIGIN = "https://api.example.test";

describe("Нативный выход", () => {
  beforeEach(() => {
    nativeExchange.mockReset();
  });

  it.each([true, false])(
    "читает статус выхода из Android: %s",
    async (pending) => {
      nativeExchange.mockResolvedValue({ status: 200, body: { pending } });

      await expect(
        createNativeChannel(ORIGIN).hasPendingLogout(),
      ).resolves.toBe(pending);

      expect(nativeExchange).toHaveBeenCalledExactlyOnceWith({
        origin: ORIGIN,
        action: "logout-status",
      });
    },
  );

  it("отклоняет ответ без подтверждённого статуса нативного выхода", async () => {
    nativeExchange.mockResolvedValue({
      status: 200,
      body: { pending: "false" },
    });

    const result = createNativeChannel(ORIGIN).hasPendingLogout();

    await expect(result).rejects.toMatchObject({ code: "BAD_RESPONSE" });
  });

  it("отличает незавершённый нативный выход от сбоя сети при обновлении", async () => {
    nativeExchange.mockRejectedValue({ code: "LOGOUT_PENDING" });

    const result = createNativeChannel(ORIGIN).refresh();

    await expect(result).rejects.toMatchObject({ code: "LOGOUT_PENDING" });
  });
});
