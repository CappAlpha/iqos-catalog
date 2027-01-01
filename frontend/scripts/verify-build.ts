import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { isIP } from "node:net";

import { parseApiOrigin } from "../src/shared/api/api-origin.util.ts";

const target = process.argv[2];
assert.ok(
  target === "web" || target === "capacitor",
  "Ожидалась цель web или capacitor",
);

const value = process.env.VITE_API_BASE_URL;
const origin = parseApiOrigin(value);
assert.ok(
  origin && origin === value,
  "VITE_API_BASE_URL должен быть HTTPS-origin без пути",
);

if (process.env.IQOS_RELEASE_BUILD === "true") {
  const { hostname } = new URL(origin);
  const dnsName = hostname.replace(/\.$/u, "");
  const localOrReserved =
    /(?:^|\.)(?:localhost|local|invalid|test|example|internal)$/u;
  assert.ok(
    dnsName.includes(".") && !isIP(dnsName) && !localOrReserved.test(dnsName),
    "Для выпуска укажите доменное имя публичного HTTPS API",
  );
}

const androidAssets = new URL(
  "../android/app/src/main/assets/",
  import.meta.url,
);
const webDir =
  target === "web"
    ? new URL("../dist/", import.meta.url)
    : new URL("public/", androidAssets);
const index = await readFile(new URL("index.html", webDir), "utf8");
const base = target === "web" ? "/iqos-catalog/" : "./";
assert.ok(
  index.includes(`src="${base}`),
  "Сборка использует неверный базовый путь",
);

const files = await readdir(webDir, { withFileTypes: true });
const scripts = files.filter(
  (file) => file.isFile() && file.name.endsWith(".js"),
);
const sources = await Promise.all(
  scripts.map(({ name }) => readFile(new URL(name, webDir), "utf8")),
);
const quotes = ['"', "'", "`"];
assert.ok(
  sources.some((source) =>
    quotes.some((quote) => source.includes(quote + origin + quote)),
  ),
  "В JavaScript сборки не найден настроенный HTTPS-origin API",
);

if (target === "capacitor") {
  const configFile = new URL("capacitor.config.json", androidAssets);
  const config: unknown = JSON.parse(await readFile(configFile, "utf8"));
  assert.ok(
    typeof config === "object" &&
      config &&
      "plugins" in config &&
      typeof config.plugins === "object" &&
      config.plugins &&
      "CatalogAuth" in config.plugins &&
      typeof config.plugins.CatalogAuth === "object" &&
      config.plugins.CatalogAuth &&
      "apiOrigin" in config.plugins.CatalogAuth &&
      config.plugins.CatalogAuth.apiOrigin === origin,
    "Android CatalogAuth использует другой origin API",
  );
}
