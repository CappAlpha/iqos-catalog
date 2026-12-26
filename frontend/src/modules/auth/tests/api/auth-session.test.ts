import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/shared/api";

import type { IAuthChannel } from "../../features/api/auth-channel";
import type {
  IAuthCoordination,
  ISessionMarker,
} from "../../features/api/auth-coordination";
import { AuthSession } from "../../features/api/auth-session";
import { createNativeChannel } from "../../features/api/native-auth-channel";
import type { TAuthView } from "../../features/model/types";
import { credentialError } from "../../features/ui/auth-message.util";

const nativeExchange = vi.hoisted(() => vi.fn());

vi.mock("@capacitor/core", () => ({
  Capacitor: { isPluginAvailable: () => true },
  registerPlugin: () => ({ exchange: nativeExchange }),
}));

function token(
  userId: string,
  version: number,
  sessionId = `session-${userId}`,
) {
  const claims = { sub: userId, sid: sessionId, jti: version };
  const payload = btoa(JSON.stringify(claims))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
  return {
    user: { id: userId, username: userId },
    accessToken: `test.${payload}.signature`,
    tokenType: "Bearer",
    expiresIn: 900,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture(initial: ISessionMarker = { generation: "", phase: "ready" }) {
  let marker = initial;
  let queue = Promise.resolve();
  const coordination: IAuthCoordination = {
    read: () => marker,
    write: (next) => {
      marker = next;
    },
    lock: (operation) => {
      const result = queue.then(operation);
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  const channel = {
    verifyCookie: true,
    issue: vi.fn<IAuthChannel["issue"]>(),
    refresh: vi.fn<IAuthChannel["refresh"]>(),
    logout: vi.fn<IAuthChannel["logout"]>().mockResolvedValue(undefined),
  };
  const api = {
    me: vi.fn<(jwt: string, signal: AbortSignal) => Promise<unknown>>(),
    logoutAll: vi
      .fn<(jwt: string) => Promise<void>>()
      .mockResolvedValue(undefined),
  };
  const tab = () => {
    const views: TAuthView[] = [];
    const session = new AuthSession(api, channel, coordination, (view) =>
      views.push(view),
    );
    return { session, views, view: () => views.at(-1) };
  };
  return { coordination, channel, api, tab };
}

const credentials = { username: "Alice", password: "A test password only" };
const invalidSession = new ApiError("SESSION_INVALID", 401);
const expiredAccess = new ApiError("ACCESS_EXPIRED", 401);

it("повторяет защищённый запрос один раз после refresh и сверяет владельца", async () => {
  const { channel, tab } = fixture();
  const { session } = tab();
  const first = token("Alice", 1);
  const second = token("Alice", 2);
  channel.refresh.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  await session.reconcile();
  const request = vi
    .fn<(jwt: string, signal: AbortSignal) => Promise<void>>()
    .mockRejectedValue(expiredAccess);

  await expect(session.withUserAccess("Bob", request)).rejects.toMatchObject({
    code: "SESSION_CHANGED",
  });
  expect(request).not.toHaveBeenCalled();

  await expect(session.withUserAccess("Alice", request)).rejects.toMatchObject({
    code: "ACCESS_EXPIRED",
  });
  expect(request.mock.calls.map(([jwt]) => jwt)).toEqual([
    first.accessToken,
    second.accessToken,
  ]);
  expect(channel.refresh).toHaveBeenCalledTimes(2);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Восстановление сессии", () => {
  it("считает первое открытие без cookie гостевым и не восстанавливает его повторно", async () => {
    const { channel, tab } = fixture();
    const { session, view } = tab();
    channel.refresh.mockRejectedValue(invalidSession);

    await session.reconcile();
    await session.reconcile(true);

    expect(view()).toEqual({ status: "guest" });
    expect(channel.refresh).toHaveBeenCalledOnce();
  });

  it("объединяет два одновременных отказа JWT в один refresh и повторяет каждый запрос один раз", async () => {
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, view } = tab();
    const first = token("Alice", 1);
    const next = token("Alice", 2);
    channel.refresh.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    api.me.mockImplementation((access) => {
      if (access === first.accessToken) return Promise.reject(expiredAccess);
      return Promise.resolve({ user: next.user });
    });

    await session.reconcile();
    await Promise.all([session.reconcile(true), session.reconcile(true)]);

    expect(channel.refresh).toHaveBeenCalledTimes(2);
    expect(api.me.mock.calls.map(([access]) => access)).toEqual([
      first.accessToken,
      first.accessToken,
      next.accessToken,
      next.accessToken,
    ]);
    expect(view()).toEqual({ status: "active", user: next.user });
  });

  it("проверяет срок перед действием после возвращения из фона и не запускает третий запрос при новом 401", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01"));
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session } = tab();
    const next = token("Alice", 2);
    channel.refresh
      .mockResolvedValueOnce(token("Alice", 1))
      .mockResolvedValueOnce(next);
    api.me.mockRejectedValue(expiredAccess);

    await session.reconcile();
    vi.advanceTimersByTime(900_000);
    await session.reconcile(true);

    expect(channel.refresh).toHaveBeenCalledTimes(2);
    expect(api.me).toHaveBeenCalledExactlyOnceWith(
      next.accessToken,
      expect.any(AbortSignal),
    );
  });

  it.each([
    new ApiError("PERMISSION_DENIED", 403),
    new ApiError("RATE_LIMITED", 429),
    new ApiError("BAD_RESPONSE", 401),
    new ApiError("NETWORK_UNCERTAIN"),
  ])("не обновляет токен при %s", async (failure) => {
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, view } = tab();
    const current = token("Alice", 1);
    channel.refresh.mockResolvedValueOnce(current);
    api.me.mockRejectedValue(failure);

    await session.reconcile();
    await session.reconcile(true);

    expect(channel.refresh).toHaveBeenCalledOnce();
    if (failure.code === "PERMISSION_DENIED")
      expect(view()).toEqual({ status: "active", user: current.user });
  });

  it("останавливает восстановление после потери ответа и после открытия другой вкладки", async () => {
    const { channel, coordination, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const original = tab();
    channel.refresh.mockRejectedValue(new ApiError("NETWORK_UNCERTAIN"));

    await original.session.reconcile();
    const reopened = tab();
    await reopened.session.reconcile();

    expect(original.view()).toEqual({ status: "blocked" });
    expect(reopened.view()).toEqual({ status: "blocked" });
    expect(coordination.read().phase).toBe("blocked");
    expect(channel.refresh).toHaveBeenCalledOnce();
  });

  it("сохраняет возможность повторить проверку при отсутствии сети до отправки", async () => {
    const { channel, coordination, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, view } = tab();
    const network = { onLine: false };
    vi.stubGlobal("navigator", network);
    channel.refresh.mockResolvedValue(token("Alice", 1));

    await session.reconcile();
    expect(view()).toEqual({ status: "unavailable" });
    expect(coordination.read().phase).toBe("ready");
    expect(channel.refresh).not.toHaveBeenCalled();

    network.onLine = true;
    await session.reconcile();
    expect(view()?.status).toBe("active");
  });

  it("запрещает повтор refresh после закрытия владельца блокировки во время обмена", async () => {
    const { channel, tab } = fixture({
      generation: "session-a",
      phase: "refreshing",
    });
    const { session, view } = tab();

    await session.reconcile();

    expect(view()).toEqual({ status: "blocked" });
    expect(channel.refresh).not.toHaveBeenCalled();
  });

  it("сериализует обмены двух вкладок", async () => {
    const { channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const first = tab();
    const second = tab();
    const reply = deferred<unknown>();
    channel.refresh
      .mockReturnValueOnce(reply.promise)
      .mockResolvedValueOnce(token("Alice", 2));

    const work = [first.session.reconcile(), second.session.reconcile()];
    await vi.waitFor(() => expect(channel.refresh).toHaveBeenCalledOnce());
    reply.resolve(token("Alice", 1));
    await Promise.all(work);

    expect(first.view()?.status).toBe("active");
    expect(second.view()?.status).toBe("active");
    expect(channel.refresh).toHaveBeenCalledTimes(2);
  });
});

describe("Вход и выход", () => {
  it.each([
    { registrationConfirmed: true, data: { registered: true } },
    { registrationConfirmed: false, data: undefined },
  ])(
    "передаёт факт регистрации при отказе Android-хранилища ($registrationConfirmed)",
    async ({ registrationConfirmed, data }) => {
      const { channel, tab } = fixture({ generation: "", phase: "guest" });
      const { session, view } = tab();
      const native = createNativeChannel("https://api.example.test");
      nativeExchange.mockRejectedValueOnce({ code: "STORAGE_ERROR", data });
      channel.issue.mockImplementation((action, input) =>
        native.issue(action, input),
      );
      channel.verifyCookie = false;

      const result = await session.signIn("register", credentials);

      expect(result).toMatchObject({
        status: "failure",
        registered: registrationConfirmed,
        error: { code: "STORAGE_ERROR" },
      });
      if (result.status !== "failure")
        throw new Error("Expected storage failure");
      expect(credentialError(result.error, result.registered, true)).toBe(
        registrationConfirmed
          ? "Аккаунт создан. Вход не подтверждён. Попробуйте войти."
          : "Хранилище сессии недоступно. Проверьте настройки приложения или браузера.",
      );
      expect(view()).toEqual({ status: "blocked" });
      expect(channel.refresh).not.toHaveBeenCalled();
    },
  );

  it("сохраняет подтверждение регистрации при заблокированной cookie", async () => {
    const { channel, tab } = fixture();
    const { session, view, views } = tab();
    channel.issue.mockResolvedValue(token("Alice", 1));
    channel.refresh.mockRejectedValue(invalidSession);

    const result = await session.signIn("register", credentials);

    expect(result).toMatchObject({
      status: "failure",
      registered: true,
      error: { code: "COOKIES_BLOCKED" },
    });
    expect(view()).toEqual({ status: "blocked" });
    expect(views.some((entry) => entry.status === "active")).toBe(false);
  });

  it("игнорирует профиль старого аккаунта после входа из другой вкладки", async () => {
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const first = tab();
    const second = tab();
    const reply = deferred<unknown>();
    const old = token("Alice", 1);
    const current = token("Boris", 1);
    channel.refresh.mockResolvedValueOnce(old).mockResolvedValue(current);
    channel.issue.mockResolvedValue(current);
    api.me.mockReturnValue(reply.promise);

    await first.session.reconcile();
    const profile = first.session.reconcile(true);
    await vi.waitFor(() => expect(api.me).toHaveBeenCalledOnce());
    await second.session.signIn("login", { ...credentials, username: "Boris" });
    await first.session.reconcile();
    reply.resolve({ user: old.user });
    await profile;

    const signal = api.me.mock.calls[0][1];
    expect(channel.logout).toHaveBeenCalledOnce();
    expect(signal.aborted).toBe(true);
    expect(first.view()).toEqual({ status: "active", user: current.user });
    expect(
      first.views.filter(
        (view) => view.status === "active" && view.user.id === "Alice",
      ),
    ).toHaveLength(1);
  });

  it("не повторяет защищённый запрос после смены идентификатора сессии при refresh", async () => {
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, view } = tab();
    channel.refresh
      .mockResolvedValueOnce(token("Alice", 1))
      .mockResolvedValueOnce(token("Alice", 2, "another-session"));
    api.me.mockRejectedValue(expiredAccess);

    await session.reconcile();
    await session.reconcile(true);

    expect(api.me).toHaveBeenCalledOnce();
    expect(view()).toEqual({ status: "blocked" });
  });

  it("сразу скрывает профиль и ждёт окончания ротации перед отзывом", async () => {
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, views, view } = tab();
    const reply = deferred<unknown>();
    channel.refresh
      .mockResolvedValueOnce(token("Alice", 1))
      .mockReturnValueOnce(reply.promise);
    api.me.mockRejectedValue(expiredAccess);

    await session.reconcile();
    const profile = session.reconcile(true);
    await vi.waitFor(() => expect(channel.refresh).toHaveBeenCalledTimes(2));
    const logout = session.logout(false);
    expect(view()).toEqual({ status: "logout-pending" });
    expect(channel.logout).not.toHaveBeenCalled();
    reply.resolve(token("Alice", 2));
    await Promise.all([profile, logout]);

    expect(channel.logout).toHaveBeenCalledOnce();
    expect(view()).toEqual({ status: "guest" });
    expect(views.filter((entry) => entry.status === "active")).toHaveLength(1);
  });

  it("после неподтверждённого выхода восстанавливает только отзыв текущего устройства", async () => {
    const { api, channel, tab, coordination } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const first = tab();
    channel.refresh.mockResolvedValueOnce(token("Alice", 1));
    channel.logout.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));
    api.logoutAll.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));

    await first.session.reconcile();
    await expect(first.session.logout(true)).resolves.toEqual({
      allUnconfirmed: true,
    });
    expect(coordination.read()).toMatchObject({
      phase: "logout-pending",
      allUnconfirmed: true,
    });
    const reopened = tab();
    await reopened.session.reconcile();
    await expect(
      reopened.session.signIn("login", credentials),
    ).resolves.toMatchObject({
      status: "failure",
      error: { code: "LOGOUT_PENDING" },
    });
    await reopened.session.logout(false);

    expect(api.logoutAll).toHaveBeenCalledOnce();
    expect(channel.refresh).toHaveBeenCalledOnce();
    expect(channel.issue).not.toHaveBeenCalled();
    expect(reopened.view()).toEqual({ status: "guest", allUnconfirmed: true });
  });

  it("отзывает сессию на сервере при сбое записи отметки выхода", async () => {
    const { channel, tab, coordination } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const first = tab();
    channel.refresh.mockResolvedValue(token("Alice", 1));
    channel.logout.mockImplementation(() => {
      channel.refresh.mockRejectedValue(invalidSession);
      return Promise.resolve();
    });
    await first.session.reconcile();
    const write = vi.spyOn(coordination, "write");
    write.mockImplementation(() => {
      throw new ApiError("STORAGE_ERROR");
    });

    await first.session.logout(false);
    expect(channel.logout).toHaveBeenCalledOnce();
    expect(first.view()).toEqual({ status: "guest" });
    expect(coordination.read().phase).toBe("ready");

    write.mockRestore();
    const reopened = tab();
    await reopened.session.reconcile();
    expect(reopened.views.some((entry) => entry.status === "active")).toBe(
      false,
    );
  });

  it("оставляет выход доступным для повтора, когда сервер и запись отметки недоступны", async () => {
    const { api, channel, tab, coordination } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, view } = tab();
    channel.refresh.mockResolvedValue(token("Alice", 1));
    channel.logout.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));
    api.logoutAll.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));
    await session.reconcile();
    const write = vi.spyOn(coordination, "write");
    write.mockImplementation(() => {
      throw new ApiError("STORAGE_ERROR");
    });

    await session.logout(true);
    await session.reconcile(true);
    await expect(session.signIn("login", credentials)).resolves.toMatchObject({
      status: "failure",
      error: { code: "LOGOUT_PENDING" },
    });
    expect(view()).toEqual({
      status: "logout-pending",
      allUnconfirmed: true,
      isStored: false,
    });
    expect(channel.refresh).toHaveBeenCalledOnce();
    expect(channel.issue).not.toHaveBeenCalled();

    write.mockRestore();
    await session.logout(false);
    expect(channel.logout).toHaveBeenCalledTimes(2);
    expect(api.logoutAll).toHaveBeenCalledOnce();
    expect(view()).toEqual({ status: "guest", allUnconfirmed: true });
  });

  it("после logout-all очищает cookie отдельным отзывом устройства", async () => {
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, view } = tab();
    const current = token("Alice", 1);
    channel.refresh.mockResolvedValue(current);

    await session.reconcile();
    await expect(session.logout(true)).resolves.toEqual({
      allUnconfirmed: false,
    });

    expect(api.logoutAll).toHaveBeenCalledExactlyOnceWith(current.accessToken);
    expect(api.logoutAll.mock.invocationCallOrder[0]).toBeLessThan(
      channel.logout.mock.invocationCallOrder[0],
    );
    expect(view()).toEqual({ status: "guest" });
  });

  it("разрешает новый вход после подтверждённого отзыва всех сессий и сбоя очистки", async () => {
    const { api, channel, tab, coordination } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const first = tab();
    const cleanup = deferred<void>();
    const next = token("Boris", 2);
    channel.refresh
      .mockResolvedValueOnce(token("Alice", 1))
      .mockResolvedValueOnce(next);
    channel.issue.mockResolvedValueOnce(next);
    channel.logout.mockImplementationOnce(async () => {
      await cleanup.promise;
      throw new ApiError("NETWORK_UNCERTAIN");
    });
    await first.session.reconcile();

    const logout = first.session.logout(true);
    await vi.waitFor(() => expect(channel.logout).toHaveBeenCalledOnce());

    expect(api.logoutAll).toHaveBeenCalledOnce();
    expect(first.view()).toEqual({ status: "guest" });
    expect(coordination.read()).toMatchObject({ phase: "guest" });
    cleanup.resolve();
    await expect(logout).resolves.toEqual({ allUnconfirmed: false });

    const reopened = tab();
    await reopened.session.reconcile();

    expect(reopened.view()).toEqual({ status: "guest" });
    expect(channel.refresh).toHaveBeenCalledOnce();
    await expect(
      reopened.session.signIn("login", { ...credentials, username: "Boris" }),
    ).resolves.toEqual({ status: "success" });
    expect(channel.logout).toHaveBeenCalledOnce();
    expect(reopened.view()).toEqual({ status: "active", user: next.user });
  });
});
