import { expect, it, vi } from "vitest";

import { ApiError } from "@/shared/api";
import { ROUTES } from "@/shared/config/routes";

import { validateCredentials } from "../../features/model/credentials.util";
import { credentialError } from "../../features/ui/auth-message.util";
import { resetCredentialsOnPageHide } from "../../features/ui/credentials-page-hide.util";
import {
  authFormRoute,
  authReturnRoute,
} from "../../features/ui/return-route.util";

it("считает символы Unicode и сохраняет пробелы в пароле", () => {
  const username = " Sample.Name ";
  const password = ` ${"😀".repeat(13)} `;

  expect(
    validateCredentials("register", { username, password }, password),
  ).toBeNull();
  expect(
    validateCredentials("register", { username, password }, password.trim()),
  ).toBe("Пароли не совпадают.");
  expect(
    validateCredentials("login", { username, password: "😀".repeat(129) }, ""),
  ).not.toBeNull();
  expect(
    validateCredentials("login", { username: "Имя", password }, ""),
  ).not.toBeNull();
  expect(
    validateCredentials(
      "login",
      { username, password: "x".repeat(15) + "\ud800" },
      "",
    ),
  ).not.toBeNull();
});

it.each([
  "//elsewhere.test",
  "/cart/../usb",
  "https://elsewhere.test",
  "/cart?secret=1",
  "/%2fother",
])(
  "разрешает возврат только на известные внутренние маршруты вместо %s",
  (target) => {
    expect(authReturnRoute(target)).toBe(ROUTES.ACCOUNT);
    expect(authFormRoute(ROUTES.LOGIN, ROUTES.CART)).toBe(
      "/login?returnTo=%2Fcart",
    );
  },
);
it("различает ошибки пароля, ограничения попыток, сети и заблокированной cookie", () => {
  expect(
    credentialError(new ApiError("INVALID_CREDENTIALS"), false, false),
  ).toMatch(/логин и пароль/u);
  expect(credentialError(new ApiError("RATE_LIMITED"), false, false)).toMatch(
    /Подождите/u,
  );
  expect(credentialError(new ApiError("OFFLINE"), false, false)).toMatch(
    /Нет подключения/u,
  );
  expect(credentialError(new ApiError("COOKIES_BLOCKED"), true, true)).toMatch(
    /Аккаунт создан/u,
  );
});

it("при уходе со страницы сбрасывает форму и скрывает пароль", () => {
  const page = new EventTarget();
  const form = { reset: vi.fn() };
  const hidePassword = vi.fn();
  vi.stubGlobal("window", page);

  try {
    const detach = resetCredentialsOnPageHide(form, hidePassword);
    expect(form.reset).not.toHaveBeenCalled();
    page.dispatchEvent(new Event("pagehide"));
    detach();
    page.dispatchEvent(new Event("pagehide"));

    expect(form.reset).toHaveBeenCalledOnce();
    expect(hidePassword).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
