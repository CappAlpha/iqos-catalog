import { expect, it, vi } from "vitest";

import { ApiError } from "@/shared/api";
import { ROUTES } from "@/shared/config/routes";

import { credentialsSchema } from "../../features/model/credentials.util";
import { credentialError } from "../../features/ui/auth-message.util";
import { resetCredentialsOnPageHide } from "../../features/ui/credentials-page-hide.util";
import {
  authFormRoute,
  authReturnRoute,
} from "../../features/ui/return-route.util";

const login = credentialsSchema("login");
const registration = credentialsSchema("register");

it("обрезает только логин и не отправляет подтверждение пароля", () => {
  const username = " Sample.Name ";
  const password = ` ${"😀".repeat(13)} `;

  const result = registration.parse({
    username,
    password,
    confirmation: password,
  });

  expect(result).toEqual({ username: "Sample.Name", password });
});

it("привязывает каждую ошибку регистрации к своему полю", () => {
  const result = registration.safeParse({
    username: "Имя",
    password: "short",
    confirmation: "other",
  });

  expect(result.error?.issues.map((issue) => issue.path)).toEqual([
    ["username"],
    ["password"],
    ["confirmation"],
  ]);
});

it("при входе не требует повторять пароль, при регистрации сравнивает его с учётом пробелов", () => {
  const credentials = { username: "abc", password: ` ${"x".repeat(14)}` };

  expect(login.parse(credentials)).toEqual(credentials);
  for (const confirmation of [undefined, "", credentials.password.trim()]) {
    const result = registration.safeParse({ ...credentials, confirmation });
    expect(result.error?.issues).toMatchObject([{ path: ["confirmation"] }]);
  }
});

it.each(["ab", "a".repeat(33), "Имя", "a b"])(
  "отклоняет недопустимый логин %s",
  (username) => {
    const result = login.safeParse({ username, password: "x".repeat(15) });

    expect(result.error?.issues[0]?.path).toEqual(["username"]);
  },
);

it.each(["😀".repeat(14), "😀".repeat(129), "x".repeat(15) + "\ud800"])(
  "отклоняет пароль с неверной длиной или некорректным Unicode",
  (password) => {
    const result = login.safeParse({ username: "abc", password });

    expect(result.error?.issues).toMatchObject([{ path: ["password"] }]);
  },
);

it("принимает логин и пароль максимальной длины", () => {
  const credentials = {
    username: "A_0-".repeat(8),
    password: "😀".repeat(128),
  };

  expect(login.parse(credentials)).toEqual(credentials);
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
