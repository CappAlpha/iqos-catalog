import type { IAccessIdentity } from "#src/auth/domain/type/session.type";

export const MAX_ACCESS_TOKEN_LENGTH = 8_192;

export interface IAccessClaims extends IAccessIdentity {
    readonly issuedAt: number;
    readonly expiresAt: number;
}

type TAccessVerification =
    | { readonly status: "valid"; readonly identity: IAccessIdentity; readonly expiresAt: number }
    | { readonly status: "invalid-access" | "access-expired" };

export interface IAccessTokenCodec {
    sign(claims: IAccessClaims): Promise<string>;
    verify(token: string, now: number): Promise<TAccessVerification>;
}

export interface IRefreshTokenCodec {
    generate(): string;
    hash(token: string): string | null;
}
