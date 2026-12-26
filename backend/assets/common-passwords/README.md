# Common password blocklist

## First run from a clean clone

Use the [project's Node.js and pnpm versions](../../../README.md#первый-запуск-с-нуля). From the repository root, install the dependencies and start the web client.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

To run the backend tests, use `pnpm --filter iqos-backend run test`. To try account registration in the browser, follow the [web setup with local HTTPS](../../../README.md#веб-с-авторизацией-на-windows).

## Blocklist data

`ncsc-2025.3.sha256` contains 190 unique SHA-256 digests in standard Base64. They come from the [NCSC list in SecLists 2025.3](https://github.com/danielmiessler/SecLists/blob/2025.3/Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt) under the included MIT license.

Each source line was trimmed and lowercased before filtering to 15–128 Unicode code points and hashing its UTF-8 bytes. The adapter applies the same normalization to look up a candidate. Argon2id receives the original password.
