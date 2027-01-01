import { z } from "zod";

import type { ICredentials, TCredentialAction } from "./types";

const username = z
  .string()
  .trim()
  .min(1, "Введите логин.")
  .min(3, "Минимум 3 символа.")
  .max(32, "Максимум 32 символа.")
  .regex(
    /^[a-zA-Z0-9_.-]+$/u,
    "Допустимы латинские буквы, цифры и знаки _ . -",
  );

const password = z
  .string()
  .min(1, "Введите пароль.")
  .refine((value) => {
    const length = Array.from(value).length;
    return length >= 15 && length <= 128;
  }, "Введите от 15 до 128 символов.")
  .refine(
    (value) => !/[\uD800-\uDFFF]/u.test(value),
    "Проверьте символы в пароле.",
  );

export const credentialsSchema = (action: TCredentialAction) =>
  z
    .object({
      username,
      password,
      confirmation: z.string().optional(),
    })
    .superRefine(({ password, confirmation }, context) => {
      if (action !== "register" || (confirmation && confirmation === password))
        return;

      context.addIssue({
        code: "custom",
        path: ["confirmation"],
        message: confirmation ? "Пароли не совпадают." : "Повторите пароль.",
      });
    })
    .transform(({ username, password }): ICredentials => ({
      username,
      password,
    }));
