# CapApp-SPM

## First run from a clean clone

On macOS, install Xcode and use the [project's Node.js and pnpm versions](../../../../README.md#первый-запуск-с-нуля). Set `VITE_API_BASE_URL` to a trusted HTTPS API origin reachable from the simulator or device if the app needs API access. Run from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build:capacitor
pnpm --filter iqos-frontend exec cap open ios
```

Select a simulator or device in Xcode and run the App scheme. [Capacitor iOS workflow](https://capacitorjs.com/docs/basics/workflow)

## Package maintenance

This package is used to host SPM dependencies for your Capacitor project

Do not modify the contents of it or there may be unintended consequences.
