import type { ApiError } from "@/shared/api";

export function credentialError(
  error: ApiError,
  registered: boolean,
  isRegistration: boolean,
): string {
  if (registered) {
    return error.code === "COOKIES_BLOCKED"
      ? "Аккаунт создан. Браузер мог заблокировать cookie API. Разрешите их и войдите."
      : "Аккаунт создан. Вход не подтверждён. Попробуйте войти.";
  }

  switch (error.code) {
    case "COOKIES_BLOCKED":
      return "Вход не подтверждён. Проверьте, разрешены ли cookie API в браузере.";
    case "INVALID_CREDENTIALS":
      return "Проверьте логин и пароль.";
    case "REGISTRATION_UNAVAILABLE":
      return "Этот логин недоступен. Выберите другой.";
    case "VALIDATION_ERROR":
    case "PAYLOAD_TOO_LARGE":
      return "Проверьте поля. Для регистрации выберите пароль, который сложно угадать.";
    case "RATE_LIMITED":
      return "Слишком много попыток. Подождите и повторите.";
    case "OFFLINE":
      return "Нет подключения. Проверьте сеть и повторите.";
    case "NETWORK_UNCERTAIN":
      return isRegistration
        ? "Ответ потерян. Аккаунт мог быть создан. После восстановления связи попробуйте войти."
        : "Ответ потерян. Проверьте подключение и повторите вход.";
    case "LOGOUT_PENDING":
      return "Завершите выход из предыдущего аккаунта.";
    case "STORAGE_ERROR":
      return "Хранилище сессии недоступно. Проверьте настройки приложения или браузера.";
    default:
      return "Сервис входа недоступен. Попробуйте позже.";
  }
}
