import type { IPasswordHasher, TPasswordVerification } from "#src/auth/application/interface/password-hasher.interface";
import { argon2, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const Argon2idParameters = { memory: 19 * 1024, passes: 2, parallelism: 1 };
const SALT_LENGTH = 16;
const TAG_LENGTH = 32;
const MAX_RUNNING = 2;
const MAX_WAITING = 8;
const derive = promisify(argon2);

// PHC encoding without padding. Cap verification cost independently of the stored parameters.
const HASH_PATTERN =
    /^\$argon2id\$v=19\$m=([1-9]\d{0,4}),t=([1-9]),p=([1-9])\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/u;

function encode(bytes: Buffer): string {
    return bytes.toString("base64").replace(/=+$/u, "");
}

function parseHash(hash: string) {
    const match = HASH_PATTERN.exec(hash);
    if (!match || match[0] !== hash) return null;

    const [, memoryText, passesText, parallelismText, saltText, tagText] = match;
    if (!saltText || !tagText) return null;

    const memory = Number(memoryText);
    const passes = Number(passesText);
    const parallelism = Number(parallelismText);
    if (parallelism > 4 || memory < 8 * parallelism || memory > 64 * 1024 || passes > 6) return null;

    const nonce = Buffer.from(saltText, "base64");
    const tag = Buffer.from(tagText, "base64");
    if (encode(nonce) !== saltText || encode(tag) !== tagText) return null;

    return { nonce, tag, memory, passes, parallelism };
}

export class PasswordHasherBusyError extends Error {
    public constructor() {
        super("The password hashing queue is full");
    }
}

export class Argon2idPasswordAdapter implements IPasswordHasher {
    private readonly randomBytes: (length: number) => Buffer;
    private readonly waiting: (() => void)[] = [];
    private running = 0;

    public constructor(randomBytes: (length: number) => Buffer) {
        this.randomBytes = randomBytes;
    }

    public async hash(password: string): Promise<string> {
        return this.run(async () => {
            const nonce = this.randomBytes(SALT_LENGTH);
            const { memory, passes, parallelism } = Argon2idParameters;
            const tag = await derive("argon2id", {
                ...Argon2idParameters,
                message: password,
                nonce,
                tagLength: TAG_LENGTH,
            });

            return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${encode(nonce)}$${encode(tag)}`;
        });
    }

    public async verify(password: string, hash: string | null): Promise<TPasswordVerification> {
        if (hash === null) {
            await this.run(() =>
                derive("argon2id", {
                    ...Argon2idParameters,
                    message: password,
                    nonce: Buffer.alloc(SALT_LENGTH),
                    tagLength: TAG_LENGTH,
                }),
            );
            return "invalid";
        }

        const parsed = parseHash(hash);
        if (!parsed) return "invalid";

        const { tag, ...parameters } = parsed;
        const actual = await this.run(() =>
            derive("argon2id", { ...parameters, message: password, tagLength: TAG_LENGTH }),
        );
        if (!timingSafeEqual(tag, actual)) return "invalid";

        return parsed.memory < Argon2idParameters.memory || parsed.passes < Argon2idParameters.passes
            ? "rehash"
            : "valid";
    }

    private async run<T>(operation: () => Promise<T>): Promise<T> {
        if (this.running < MAX_RUNNING) {
            this.running++;
        } else {
            if (this.waiting.length >= MAX_WAITING) throw new PasswordHasherBusyError();

            const slot = Promise.withResolvers<void>();
            this.waiting.push(slot.resolve);
            await slot.promise;
        }

        try {
            return await operation();
        } finally {
            const next = this.waiting.shift();
            if (next) next();
            else this.running--;
        }
    }
}
