import { parseApiOrigin } from "@/shared/api";

export const API_ORIGIN = parseApiOrigin(import.meta.env.VITE_API_BASE_URL);

export const IQOS_ORIGIN =
  import.meta.env.VITE_IQOS_ORIGIN || "https://www.iqos.ru";

const GITHUB_REPO =
  import.meta.env.VITE_GITHUB_REPO || "CappAlpha/iqos-catalog";

export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export const IS_DEV = import.meta.env.DEV;
