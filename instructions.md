# Project-Specific Instructions

Read [AGENTS.md](AGENTS.md) for project rules and package-manager requirements.

## Local Commands

Use Node.js 24. Inspect scripts and configuration before running checks and obtain any permissions required by the global rules.

Run client commands from the workspace root. The root scripts delegate to the `iqos-frontend` package in `frontend/`. Install workspace dependencies with `pnpm install --frozen-lockfile` using the single root lockfile.

- `pnpm dev` starts the Vite development server. Vite can load protected environment files.
- `pnpm --filter iqos-backend run dev` starts Fastify in watch mode. For browser sign-in, use the local HTTPS setup described in the [delivery plan](docs/backend/07-delivery.md#проверка-локально).
- `pnpm build` checks types with `tsc -b` and builds the web app into protected `frontend/dist/`. `pnpm build:capacitor` checks types, builds the app into `frontend/dist-capacitor/`, and runs Capacitor sync. Both build scripts can write TypeScript build metadata to `frontend/node_modules/.tmp`.
- `pnpm lint` writes ESLint's cache. `pnpm lint:fix` also applies fixes to files. Use `pnpm lint:all` for a full pass without cached results because type-aware rules can depend on other files.
- `pnpm test` runs Vitest in both packages. `pnpm --filter iqos-backend run test` runs the backend suite. `pnpm test:watch` runs the frontend suite in watch mode. Use `pnpm --filter iqos-frontend exec vitest run src/path/to/file.test.ts` for an individual test.
- `pnpm build:server` type-checks and compiles the backend. CI then invokes `pnpm --filter iqos-backend run test:delivery` to check the compiled migration CLI and API against a disposable SQLite database and the local XML file.
- `pnpm knip` reports unused code and dependencies.
- `pnpm format` rewrites JavaScript, TypeScript, CSS, and SCSS files under `frontend/src/` with Prettier.
- The `prepare` script configures the pre-commit hook through `simple-git-hooks`. The hook runs `lint-staged`, which can modify staged files. Get explicit permission before installing dependencies or configuring hooks.

Vitest uses [frontend/vitest.config.ts](frontend/vitest.config.ts) to run `frontend/src/**/*.test.ts` in Node with environment-file loading disabled and without the application's Vite plugins. Tests in `frontend/src/modules/<domain>/tests/` mirror that module's `features/` structure. Tests for shared code can live beside the code they cover.

### Backend SQLite

- Use Node.js 24.7 or later within the 24.x line for the built-in Argon2id implementation.
- Run `pnpm db:migrate` before starting the backend. Set the same `SQLITE_PATH` for the migration and the server. Startup checks the schema version and leaves migration to the CLI.
- The account migration requires empty legacy order tables. If the `001` database has orders or positions, stop writes, create and verify a backup that includes WAL data, and select a new `SQLITE_PATH` explicitly. Run rollback only on a disposable empty database. See [the account migration plan](docs/backend/04-1-accounts.md).

### Backend sessions

- Server startup requires `AUTH_ISSUER`, `AUTH_AUDIENCE`, `AUTH_ACTIVE_KID`, and `AUTH_SIGNING_KEYS`. Supply the latter as a JSON array of objects with `kid` and `key` properties. Each key must be at least 32 cryptographically random bytes encoded in unpadded base64url. The active key ID must appear in the array.
- Access, idle, and absolute lifetimes default to 900, 604800, and 2592000 seconds. Overrides must satisfy `0 < access < idle ≤ absolute ≤ 31536000`. See [the session plan](docs/backend/04-2-sessions.md) for key rotation and session expiry.

### Backend auth transport

- Set `AUTH_WEB_ORIGINS` to the comma-separated HTTPS origins trusted for Web sign-in. These origins also have access to shared routes through CORS. Use `CORS_ORIGINS` for additional origins that need shared routes.
- `AUTH_WEB_COOKIE_SAME_SITE` defaults to `Strict`. Use `None` explicitly for a cross-site demonstration.
- Set `VITE_API_BASE_URL` to the public HTTPS API origin, with no path. For Android, set the same value in the build process environment so both Vite and Capacitor sync use it. The native plugin checks that the WebView uses the configured origin.
- For the local HTTPS reverse proxy, set `AUTH_TRUST_LOOPBACK_PROXY=true` and bind Fastify to `127.0.0.1` or `::1`. The proxy must replace `X-Forwarded-Proto`, `X-Forwarded-For` and `X-Forwarded-Host` with verified request data. Keep the upstream listener private. See [the auth transport plan](docs/backend/04-4-auth-transport.md).

### First administrator

Run the local command after migrating the intended database and registering the account. Replace both arguments with the absolute path to the existing SQLite file and the account UUID.

```powershell
pnpm --filter iqos-backend exec node --conditions=development src/bootstrap-admin.ts "<absolute SQLite file path>" "<user UUID>"
```

The command requires a database with no administrators, revokes the selected account's sessions, and records the assignment in the role audit. Sign in again to use the new role. Migration 003 refuses rollback if the database contains role audit history or additional role assignments. See [the authorization plan](docs/backend/04-5-authorization.md).

## CI & Publishing

[The CI workflow](.github/workflows/ci.yml) runs lint, informational Knip, both test suites, the backend build and the delivery test, and the web build. It runs on PRs targeting `main` and on pushes to `add-backend` and `main`.

On PRs and pushes to `add-backend`, CI checks Capacitor build and sync before the web build. The `add-backend` push also assembles the Android APK. These builds use the test origin `https://catalog-api.invalid`.

On pushes to `main`, including PR merges, CI builds the Android debug APK alongside `build-and-test`. The web deploy starts after `build-and-test` succeeds. The `publish-apk` job creates GitHub Release `v1.0.<run_number>` after both `build-and-test` and `build-apk` succeed.

Any push requires explicit permission under the global rules. A push to `main` additionally requires explicit authorization for the resulting deployment and release; permission to push alone does not authorize those side effects.

For timing comparisons, measure from the start of the CI run to `Create GitHub Release` and to successful deployment in the matching `pages-build-deployment` run. Compare `Build Android APK` and the Gradle cache restore and save times separately for hits and misses. A change to `android/gradle.properties` changes the Gradle cache key, so measure again after the first successful build populates the new cache.

## Environment Variables

The Web and APK release builds require the repository variable `VITE_API_BASE_URL` to contain the canonical HTTPS origin of the public API on a DNS hostname. CI verifies the origin in the Web and Android JavaScript and in the synced CatalogAuth configuration.

The builds also receive these optional repository variables.

- `VITE_IQOS_ORIGIN`
- `VITE_GITHUB_REPO`

The [client configuration](frontend/src/shared/config/env.ts) uses defaults for unset or empty `VITE_IQOS_ORIGIN` and `VITE_GITHUB_REPO`. The catalog uses `VITE_API_BASE_URL` as its HTTPS origin. The server config selects the XML source. Vite resolves environment files from the workspace root.

Environment files, including `.env.example` and `.env`, are protected by the global rules. Do not read, copy, create, or modify them without explicit permission for the exact paths and operations. A successful build alone does not verify that API URLs are configured or that runtime requests work.

## Build Targets & Paths

- The web build uses `/iqos-catalog/` as the Vite base path for GitHub Pages. The web router uses `import.meta.env.BASE_URL` as its basename. Keep the router and asset paths consistent with the base path. CI copies `frontend/dist/index.html` to `frontend/dist/404.html` as the fallback for direct navigation to SPA routes.
- The Capacitor router uses `/` as its basename and assets use relative paths.
- `pnpm build:capacitor` uses Vite mode `capacitor` with base path `./` and output directory `frontend/dist-capacitor/`. [The Capacitor config](frontend/capacitor.config.ts) resolves `webDir` relative to `frontend/`. The subsequent Capacitor sync modifies native project files and can copy protected assets. Inspect the scope and obtain the required permission before running it.
- The Vite visualizer writes `frontend/bundle-stats.html` for the web build and `frontend/bundle-stats-capacitor.html` for the Capacitor build. Open either report manually in a browser.

## Architecture & Structure

- **Entrypoint:** `frontend/src/main.tsx`. App-level setup, routing, and global styles are in `frontend/src/app/`.
- **Imports:** Use `@/` alias for `frontend/src` mapping.
- **Project structure:** see [README.md](README.md) ("Описание архитектуры") — it is the canonical description. Short version: domain modules in `frontend/src/modules/<domain>/` (`bluetooth`, `usb`, `catalog`, `cart`), each containing `pages/`, `features/`, `tests/`; features are split into `ui`, `model`, `api`, `lib`, `hooks` segments.
- **Device Features:** Bluetooth and USB implement platform-specific strategy interfaces. Do not branch platform logic inside page components.
- **Platform Detection:** Centralized in `src/shared/config/platform.ts`. Only builds in Vite mode `capacitor` use the native bridge. Guard native dynamic imports with a direct Vite mode check so the web build excludes those modules. Native features use Capacitor. Browser features use Web Bluetooth and Web USB.
- **Device Support:** `USB_SUPPORT` and `BLUETOOTH_SUPPORT` provide the selected transport (`native`, `web`, or `null`) and a reason code when unavailable. Models, strategy factories, and navigation use this same result. Native platforms never fall back to Web APIs when a plugin is unavailable.

## Styling Conventions

- The catalog product grid intentionally shows skeletons while the feed loads and on any actual change to categories, sorting, or page, including changes restored from the URL. Cached data still uses the skeleton as the transition between result sets. Apply the URL state before rendering the incoming catalog so the route animation shows the correct filters and loading state from its first visible frame.
- Prefer `var(--vh)` for viewport-relative heights. It uses `1svh` when supported and falls back to `1vh`. For widths, follow the surrounding styles, which use `var(--vw)` and `vw`.
- Class composition: use the `clsx` utility for conditional or multiple styles.

## Native Platforms

- Do not edit generated web assets inside native `public` directories manually. Run `pnpm build:capacitor` and inspect the synced platform files.
- Build the Android debug APK separately with Gradle after `pnpm build:capacitor`. See the [README build steps](README.md#инструкция-по-сборке-и-запуску) for prerequisites, platform-specific commands, and the APK path. Inspect native build scripts and confirm the required access before running them.
