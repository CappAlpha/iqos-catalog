import { ROUTES } from "@/shared/config/routes";

export function authReturnRoute(value: string | null): string {
  return value === ROUTES.CART ||
    value === ROUTES.CATALOG ||
    value === ROUTES.ACCOUNT
    ? value
    : ROUTES.ACCOUNT;
}

export function authFormRoute(
  path: typeof ROUTES.LOGIN | typeof ROUTES.REGISTER,
  returnTo: string,
): string {
  const query = new URLSearchParams({ returnTo: authReturnRoute(returnTo) });
  return `${path}?${query}`;
}
