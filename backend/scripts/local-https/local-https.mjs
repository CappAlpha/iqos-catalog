import { Buffer } from "node:buffer";
import { execFile, fork } from "node:child_process";
import { relative, resolve } from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { URL } from "node:url";
import { promisify } from "node:util";

const publicOrigin = new URL("https://localhost:8443");
const upstream = "http://127.0.0.1:3001";
const frontendRoot = resolve(import.meta.dirname, "../../../frontend");
const sourceRoot = resolve(frontendRoot, "src");
const viteCacheDir = resolve(import.meta.dirname, "../../data.local/vite-cache");
const execute = promisify(execFile);

const protectedPath =
  /(?:^|\/)(?:\.git|dist|vendor|\.venv|__pycache__)(?:\/|$)|(?:^|\/)(?:[^/]*\.env(?:\.[^/]*)?|package-lock\.json)$|\.(?:png|ogg|wav|blend|crt|pem|pfx)$/i;

function isIgnoredByWatcher(file) {
  const projectPath = relative(frontendRoot, file).replaceAll("\\", "/");
  if (projectPath === "" || projectPath === "index.html") return false;
  return (
    (projectPath !== "src" && !projectPath.startsWith("src/")) ||
    protectedPath.test(projectPath)
  );
}

async function loadTlsOptions() {
  // PowerShell 7 leaves its module paths in place when Node launches Windows PowerShell.
  const windowsPowerShellEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name.toUpperCase() !== "PSMODULEPATH",
    ),
  );
  try {
    const { stdout } = await execute(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-File",
        resolve(import.meta.dirname, "start-https.ps1"),
        "-PipeCertificate",
      ],
      { env: windowsPowerShellEnv, windowsHide: true, timeout: 10_000 },
    );
    const { pfx, passphrase } = JSON.parse(stdout);
    return { pfx: Buffer.from(pfx, "base64"), passphrase };
  } catch {
    throw new Error(
      "Cannot load the local HTTPS certificate. " +
        "Run backend/scripts/local-https/start-https.ps1 -SetupCertificate in Windows PowerShell 5.1.",
    );
  }
}

async function startBackend(server) {
  const backend = fork(resolve(import.meta.dirname, "local-backend.mjs"), {
    execArgv: ["--conditions=development"],
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    windowsHide: true,
  });
  const disconnect = () => {
    if (backend.connected) backend.disconnect();
  };
  server.httpServer.once("close", disconnect);
  let timeout;
  try {
    await new Promise((ready, fail) => {
      timeout = setTimeout(() => fail(new Error("Local Fastify did not start in time.")), 10_000);
      backend.once("error", fail);
      backend.once("exit", (code) => fail(new Error(`Local Fastify stopped (${code}).`)));
      backend.once("message", (message) => {
        if (message === "listening") ready();
      });
    });
  } catch (error) {
    disconnect();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function createLocalViteConfig() {
  const https = await loadTlsOptions();
  return {
    envDir: false,
    publicDir: false,
    cacheDir: viteCacheDir,
    plugins: [{ name: "iqos-local-fastify", configureServer: startBackend }],
    define: {
      "import.meta.env.VITE_API_BASE_URL": JSON.stringify(publicOrigin.origin),
    },
    server: {
      host: publicOrigin.hostname,
      port: Number(publicOrigin.port),
      strictPort: true,
      cors: false,
      forwardConsole: false,
      https,
      fs: {
        allow: [sourceRoot, resolve(frontendRoot, "index.html"), viteCacheDir],
        deny: [
          "**/.env",
          "**/.env.*",
          "**/*.env",
          "**/*.env.*",
          "**/package-lock.json",
          "**/{.git,vendor,.venv,__pycache__}/**",
          `${sourceRoot.replaceAll("\\", "/")}/**/dist/**`,
          "**/*.{png,ogg,wav,blend}",
          "**/*.{crt,pem,key,p12,pfx,cer,der}",
          "**/{.npmrc,.yarnrc.yml}",
        ],
      },
      watch: { ignored: isIgnoredByWatcher },
      proxy: {
        "/api/": {
          target: upstream,
          configure: (proxy) => {
            proxy.on("proxyReq", (outgoing, incoming) => {
              outgoing.setHeader("x-forwarded-proto", publicOrigin.protocol.slice(0, -1));
              outgoing.setHeader("x-forwarded-host", publicOrigin.host);
              outgoing.setHeader("x-forwarded-for", incoming.socket.remoteAddress);
            });
          },
        },
      },
    },
  };
}
