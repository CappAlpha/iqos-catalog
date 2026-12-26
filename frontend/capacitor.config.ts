import type { CapacitorConfig } from "@capacitor/cli";

const apiOrigin = process.env.VITE_API_BASE_URL;

const config: CapacitorConfig = {
  appId: "io.github.cappalpha",
  appName: "iqos",
  webDir: "dist-capacitor",
  // Capacitor's debug logging includes bridge arguments and responses.
  android: { loggingBehavior: "none" },
  plugins: {
    CatalogAuth: {
      apiOrigin: apiOrigin ? new URL(apiOrigin).origin : "",
    },
  },
  // Keep the USB serial plugin out of native builds while native USB is disabled.
  includePlugins: [
    "@capacitor-community/bluetooth-le",
    "@capacitor/app",
    "@capacitor/file-transfer",
    "@capacitor/filesystem",
    "@capacitor/preferences",
    "@capawesome-team/capacitor-file-opener",
  ],
};

export default config;
