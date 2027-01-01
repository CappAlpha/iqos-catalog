import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const DigestsFile = new URL("../../../../assets/common-passwords/ncsc-2025.3.sha256", import.meta.url);

const AdditionalCommonPasswords = new Set([
    "correcthorsebatterystaple",
    "correct horse battery staple",
    "passwordpassword",
    "password123456789",
    "qwertyuiopasdfghjkl",
    "0123456789012345",
]);

export async function loadCommonPasswordCheck(): Promise<(password: string) => boolean> {
    const data = await readFile(DigestsFile, "utf8");
    const digests = new Set(data.trimEnd().split(/\r?\n/u));
    if ([...digests].some((digest) => !/^[A-Za-z0-9+/]{43}=$/u.test(digest))) {
        throw new Error("Invalid common password blocklist");
    }

    return (password) => {
        const candidate = password.trim().toLowerCase();
        if (!candidate || /^(.{1,4})\1+$/su.test(candidate) || AdditionalCommonPasswords.has(candidate)) return true;

        const digest = createHash("sha256").update(candidate, "utf8").digest("base64");
        return digests.has(digest);
    };
}
