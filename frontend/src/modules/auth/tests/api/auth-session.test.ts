import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/shared/api";

import type { IAuthChannel } from "../../features/api/auth-channel";
import {
  createAuthCoordination,
  type IAuthCoordination,
  type ISessionMarker,
} from "../../features/api/auth-coordination";
import { watchAuth } from "../../features/api/auth-runtime";
import { AuthSession } from "../../features/api/auth-session";
import { createNativeChannel } from "../../features/api/native-auth-channel";
import { AuthModel } from "../../features/model/authM";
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

function fixture(
  initial: ISessionMarker = { generation: "session-a", phase: "ready" },
) {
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
  const tab = (tabCoordination = coordination) => {
    const views: TAuthView[] = [];
    const createSession = (publish: (view: TAuthView) => void) =>
      new AuthSession(api, channel, tabCoordination, (view) => {
        views.push(view);
        publish(view);
      });
    const session = createSession(() => undefined);
    return {
      session,
      views,
      view: () => views.at(-1),
      createModel: () => new AuthModel(createSession),
      open: () => session.reconcile(),
    };
  };
  return { coordination, channel, api, tab };
}

const credentials = { username: "Alice", password: "A test password only" };
const invalidSession = new ApiError("SESSION_INVALID", 401);
const expiredAccess = new ApiError("ACCESS_EXPIRED", 401);

function stubBrowserStorage(
  coordination: IAuthCoordination,
  allowsCookies = true,
) {
  const origin = "https://api.example.test";
  let stored = JSON.stringify(coordination.read());
  let isWritable = true;
  let cookie = "";
  vi.stubGlobal("document", {
    get cookie() {
      return cookie;
    },
    set cookie(value: string) {
      if (allowsCookies)
        cookie = value.includes("Max-Age=0") ? "" : value.split(";")[0];
    },
  });
  vi.stubGlobal("localStorage", {
    getItem: () => stored,
    setItem: (_key: string, value: string) => {
      if (!isWritable) throw new Error("storage is read-only");
      stored = value;
    },
  });
  vi.stubGlobal("navigator", {
    onLine: true,
    locks: {
      request: (_key: string, operation: () => unknown) =>
        coordination.lock(operation),
    },
  });
  return {
    coordinate: () => createAuthCoordination(origin, false),
    setWritable: (value: boolean) => {
      isWritable = value;
    },
  };
}

function pageEvents(auth: AuthModel) {
  const origin = "https://api.example.test";
  const window = new EventTarget();
  const dataset: Record<string, string> = {};
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    documentElement: { dataset },
  });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  const stop = watchAuth(auth, origin, false);

  return {
    stop,
    isMasked: () => "authCheck" in dataset,
    hide: () => {
      document.visibilityState = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("pagehide"));
      document.visibilityState = "visible";
    },
    show: () => document.dispatchEvent(new Event("visibilitychange")),
    restore: () =>
      window.dispatchEvent(
        Object.assign(new Event("pageshow"), { persisted: true }),
      ),
    storage: () =>
      window.dispatchEvent(
        Object.assign(new Event("storage"), { key: `iqos:auth:${origin}` }),
      ),
  };
}

describe("Проверка сессии при возврате на страницу", () => {
  it.each([
    ["storage первым и профиль подтверждён", true, null, "active"],
    ["возврат первым и профиль подтверждён", false, null, "active"],
    ["storage первым и сессия отозвана", true, invalidSession, "expired"],
    ["возврат первым и сессия отозвана", false, invalidSession, "expired"],
    [
      "storage первым и сеть недоступна",
      true,
      new ApiError("NETWORK_UNCERTAIN"),
      "unavailable",
    ],
    [
      "возврат первым и сеть недоступна",
      false,
      new ApiError("NETWORK_UNCERTAIN"),
      "unavailable",
    ],
  ] as const)(
    "скрывает личные данные, когда %s",
    async (_scenario, storageFirst, error, status) => {
      const { api, channel, tab } = fixture({
        generation: "session-a",
        phase: "ready",
      });
      const user = token("Alice", 1).user;
      const profile = deferred<ApiError | null>();
      channel.refresh.mockResolvedValue(token("Alice", 1));
      api.me.mockImplementation(async () => {
        const failure = await profile.promise;
        if (failure) throw failure;
        return { user };
      });
      const auth = tab().createModel();
      const page = pageEvents(auth);
      try {
        await vi.waitFor(() => expect(auth.user).toEqual(user));
        page.hide();
        expect(page.isMasked()).toBe(true);

        if (storageFirst) page.storage();
        else page.show();

        expect(api.me).toHaveBeenCalledOnce();
        if (storageFirst) page.show();
        else page.storage();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        expect(page.isMasked()).toBe(true);

        page.restore();
        expect(api.me).toHaveBeenCalledOnce();
        profile.resolve(error);
        await vi.waitFor(() => expect(page.isMasked()).toBe(false));
        expect(auth.view.status).toBe(status);
        expect(auth.user).toEqual(status === "active" ? user : null);
        page.restore();
        expect(api.me).toHaveBeenCalledOnce();
      } finally {
        profile.resolve(error);
        page.stop();
      }
    },
  );

  it("дожидается сессии нового владельца и игнорирует запоздавший профиль старого", async () => {
    const { api, channel, coordination, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const alice = token("Alice", 1);
    const boris = token("Boris", 1);
    const oldProfile = deferred<unknown>();
    const newSession = deferred<unknown>();
    channel.refresh
      .mockResolvedValueOnce(alice)
      .mockReturnValueOnce(newSession.promise);
    api.me.mockReturnValue(oldProfile.promise);
    const auth = tab().createModel();
    const page = pageEvents(auth);
    try {
      await vi.waitFor(() => expect(auth.user).toEqual(alice.user));
      page.hide();
      page.restore();
      page.show();
      expect(api.me).toHaveBeenCalledOnce();

      coordination.write({ generation: "session-b", phase: "ready" });
      page.storage();
      await vi.waitFor(() => expect(channel.refresh).toHaveBeenCalledTimes(2));
      expect(page.isMasked()).toBe(true);
      expect(auth.user).toBeNull();
      expect(api.me.mock.calls[0][1].aborted).toBe(true);

      newSession.resolve(boris);
      await vi.waitFor(() => expect(page.isMasked()).toBe(false));
      expect(auth.user).toEqual(boris.user);

      oldProfile.resolve({ user: alice.user });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(auth.user).toEqual(boris.user);
      expect(api.me).toHaveBeenCalledOnce();
    } finally {
      oldProfile.resolve({ user: alice.user });
      newSession.resolve(boris);
      page.stop();
    }
  });
});

it("повторяет защищённый запрос один раз после refresh и сверяет владельца", async () => {
  const { channel, tab } = fixture();
  const { session, open } = tab();
  const first = token("Alice", 1);
  const second = token("Alice", 2);
  channel.refresh.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  await open();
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
  it("оставляет первое открытие без сохранённого поколения гостевым", async () => {
    const { channel, tab } = fixture({ generation: "", phase: "ready" });
    const { session, view } = tab();
    channel.refresh.mockRejectedValue(invalidSession);

    await session.reconcile();
    await session.reconcile(true);

    expect(view()).toEqual({ status: "guest" });
    expect(channel.refresh).not.toHaveBeenCalled();
  });

  it("объединяет два одновременных отказа JWT в один refresh и повторяет каждый запрос один раз", async () => {
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, view, open } = tab();
    const first = token("Alice", 1);
    const next = token("Alice", 2);
    channel.refresh.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    api.me.mockImplementation((access) => {
      if (access === first.accessToken) return Promise.reject(expiredAccess);
      return Promise.resolve({ user: next.user });
    });

    await open();
    const request = (jwt: string, signal: AbortSignal) => api.me(jwt, signal);
    await Promise.all([
      session.withUserAccess("Alice", request),
      session.withUserAccess("Alice", request),
    ]);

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
    const { session, open } = tab();
    const next = token("Alice", 2);
    channel.refresh
      .mockResolvedValueOnce(token("Alice", 1))
      .mockResolvedValueOnce(next);
    api.me.mockRejectedValue(expiredAccess);

    await open();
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
    const { session, view, open } = tab();
    const current = token("Alice", 1);
    channel.refresh.mockResolvedValueOnce(current);
    api.me.mockRejectedValue(failure);

    await open();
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

    await original.open();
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
    const { session, view, open } = tab();
    const network = { onLine: false };
    vi.stubGlobal("navigator", network);
    channel.refresh.mockResolvedValue(token("Alice", 1));

    await open();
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

    const work = [first.open(), second.open()];
    await vi.waitFor(() => expect(channel.refresh).toHaveBeenCalledOnce());
    reply.resolve(token("Alice", 1));
    await Promise.all(work);

    expect(first.view()?.status).toBe("active");
    expect(second.view()?.status).toBe("active");
    expect(channel.refresh).toHaveBeenCalledTimes(2);
  });

  it("восстанавливает вход новой вкладки после обновления сессии предыдущей", async () => {
    const { channel, tab } = fixture();
    const first = tab();
    const second = tab();
    const reply = deferred<unknown>();
    const refreshed = token("Alice", 2);
    channel.refresh
      .mockReturnValueOnce(reply.promise)
      .mockResolvedValueOnce(refreshed);

    const opening = first.open();
    await vi.waitFor(() => expect(channel.refresh).toHaveBeenCalledOnce());
    const checking = second.session.reconcile();
    expect(second.view()).toEqual({ status: "loading" });
    expect(channel.refresh).toHaveBeenCalledOnce();
    reply.resolve(token("Alice", 1));
    await Promise.all([opening, checking]);

    expect(channel.refresh).toHaveBeenCalledTimes(2);
    expect(second.view()).toEqual({ status: "active", user: refreshed.user });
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

    await first.open();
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
    const { session, view, open } = tab();
    channel.refresh
      .mockResolvedValueOnce(token("Alice", 1))
      .mockResolvedValueOnce(token("Alice", 2, "another-session"));
    api.me.mockRejectedValue(expiredAccess);

    await open();
    await session.reconcile(true);

    expect(api.me).toHaveBeenCalledOnce();
    expect(view()).toEqual({ status: "blocked" });
  });

  it("сразу скрывает профиль и ждёт окончания ротации перед отзывом", async () => {
    const { api, channel, tab } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, views, view, open } = tab();
    const reply = deferred<unknown>();
    channel.refresh
      .mockResolvedValueOnce(token("Alice", 1))
      .mockReturnValueOnce(reply.promise);
    api.me.mockRejectedValue(expiredAccess);

    await open();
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

    await first.open();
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
    await first.open();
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
    await reopened.open();
    expect(channel.refresh).toHaveBeenCalledTimes(2);
    expect(reopened.views.some((entry) => entry.status === "active")).toBe(
      false,
    );
  });

  it("после сбоя записи и отзыва продолжает выход в новой вкладке без восстановления аккаунта", async () => {
    const { channel, tab, coordination } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const browser = stubBrowserStorage(coordination);
    const first = tab(browser.coordinate());
    const alice = token("Alice", 1);
    channel.refresh.mockResolvedValue(alice);
    await first.open();
    browser.setWritable(false);
    channel.logout.mockRejectedValueOnce(new ApiError("OFFLINE"));

    await first.session.logout(false);
    expect(first.view()).toEqual({ status: "logout-pending" });
    browser.setWritable(true);
    const reopened = tab(browser.coordinate());
    await reopened.session.reconcile();

    expect(reopened.view()).toEqual({ status: "logout-pending" });
    expect(reopened.views.every((view) => view.status !== "active")).toBe(true);
    expect(channel.refresh).toHaveBeenCalledOnce();

    await reopened.session.logout(false);
    expect(reopened.view()).toEqual({ status: "guest" });
    expect(channel.logout).toHaveBeenCalledTimes(2);
    const guest = tab(browser.coordinate());
    await guest.open();
    expect(guest.view()).toEqual({ status: "guest" });
    expect(channel.refresh).toHaveBeenCalledOnce();
  });

  it("скрывает владельца во второй вкладке и не отзывает сессию нового владельца при повторе", async () => {
    const { channel, tab, coordination } = fixture();
    const browser = stubBrowserStorage(coordination, false);
    const model = () => tab(browser.coordinate()).createModel();
    const first = model();
    const second = model();
    const alice = token("Alice", 1);
    const boris = token("Boris", 1);
    const login = deferred<unknown>();
    channel.refresh.mockResolvedValue(alice);
    const stopFirst = first.watchLogout();
    const stopSecond = second.watchLogout();
    try {
      await Promise.all([first.reconcile(), second.reconcile()]);
      expect(second.user).toEqual(alice.user);
      browser.setWritable(false);
      channel.logout.mockRejectedValueOnce(new ApiError("OFFLINE"));

      await first.logout();
      await vi.waitFor(() => expect(second.user).toBeNull());
      await second.reconcile(true);
      const unfinished = second.view;
      expect(unfinished).toMatchObject({
        status: "logout-pending",
        isStored: false,
      });

      browser.setWritable(true);
      const replacement = model();
      channel.issue.mockReturnValueOnce(login.promise);
      channel.refresh.mockResolvedValue(boris);
      const opening = replacement.submit("login", {
        ...credentials,
        username: "Boris",
      });
      await vi.waitFor(() => expect(channel.issue).toHaveBeenCalledOnce());
      const finishing = second.finishLogout(unfinished);
      login.resolve(boris);
      await Promise.all([opening, finishing]);
      await second.finishLogout(unfinished);

      expect(second.user).toEqual(boris.user);
      expect(replacement.user).toEqual(boris.user);
      expect(channel.logout).toHaveBeenCalledTimes(2);
    } finally {
      login.resolve(boris);
      stopFirst();
      stopSecond();
    }
  });

  it("показывает незавершённый нативный выход до запроса обновления", async () => {
    const { channel, tab } = fixture();
    Object.assign(channel, {
      hasPendingLogout: () => Promise.resolve(true),
    });
    const reopened = tab();

    await reopened.session.reconcile();

    expect(reopened.view()).toEqual({ status: "logout-pending" });
    expect(channel.refresh).not.toHaveBeenCalled();
  });

  it("оставляет выход доступным для повтора, когда сервер и запись отметки недоступны", async () => {
    const { api, channel, tab, coordination } = fixture({
      generation: "session-a",
      phase: "ready",
    });
    const { session, view, open } = tab();
    channel.refresh.mockResolvedValue(token("Alice", 1));
    channel.logout.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));
    api.logoutAll.mockRejectedValueOnce(new ApiError("NETWORK_UNCERTAIN"));
    await open();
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
    const { session, view, open } = tab();
    const current = token("Alice", 1);
    channel.refresh.mockResolvedValue(current);

    await open();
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
    await first.open();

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
