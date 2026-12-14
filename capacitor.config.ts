import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "io.github.cappalpha",
  appName: "iqos",
  webDir: "dist-capacitor",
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
