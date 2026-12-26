import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import process from "node:process";

import { buildApp } from "#src/app";

const { app, config } = await buildApp({
  HOST: "127.0.0.1",
  PORT: "3001",
  CATALOG_MODE: "local",
  SQLITE_PATH: resolve(import.meta.dirname, "../../data.local/iqos.sqlite"),
  AUTH_ISSUER: "iqos-local",
  AUTH_AUDIENCE: "iqos-catalog",
  AUTH_ACTIVE_KID: "local-https",
  AUTH_SIGNING_KEYS: JSON.stringify([
    { kid: "local-https", key: randomBytes(32).toString("base64url") },
  ]),
  AUTH_WEB_ORIGINS: "https://localhost:8443",
  AUTH_TRUST_LOOPBACK_PROXY: "true",
});

try {
  if (process.connected) {
    await app.listen({ host: config.host, port: config.port });
    if (process.connected) {
      process.once("disconnect", () => void app.close());
      process.send("listening");
    } else {
      await app.close();
    }
  } else {
    await app.close();
  }
} catch (error) {
  await app.close();
  throw error;
}
