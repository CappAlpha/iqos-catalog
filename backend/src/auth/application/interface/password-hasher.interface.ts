export type TPasswordVerification = "invalid" | "valid" | "rehash";

export interface IPasswordHasher {
    hash(password: string): Promise<string>;
    verify(password: string, hash: string | null): Promise<TPasswordVerification>;
}
