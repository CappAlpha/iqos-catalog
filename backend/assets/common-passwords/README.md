# Common password blocklist

`ncsc-2025.3.sha256` contains 190 unique SHA-256 digests in standard Base64. They come from the [NCSC list in SecLists 2025.3](https://github.com/danielmiessler/SecLists/blob/2025.3/Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt) under the included MIT license.

Each source line was trimmed and lowercased before filtering to 15–128 Unicode code points and hashing its UTF-8 bytes. The adapter applies the same normalization to look up a candidate. Argon2id receives the original password.
