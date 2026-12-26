import type { ICredentials, TCredentialAction } from "./types";

export function validateCredentials(
  action: TCredentialAction,
  credentials: ICredentials,
  confirmation: string,
): string | null {
  if (!/^[a-zA-Z0-9_.-]{3,32}$/u.test(credentials.username.trim())) {
    return "Введите логин из 3–32 латинских букв, цифр или знаков _, . и -.";
  }
  const { password } = credentials;
  const length = Array.from(password).length;
  if (length < 15 || length > 128 || /[\uD800-\uDFFF]/u.test(password)) {
    return "Введите пароль из 15–128 символов.";
  }
  if (action === "register" && password !== confirmation)
    return "Пароли не совпадают.";
  return null;
}
