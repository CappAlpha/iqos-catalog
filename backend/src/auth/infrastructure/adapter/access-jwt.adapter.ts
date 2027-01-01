import { MAX_ACCESS_TOKEN_LENGTH } from "#src/auth/application/interface/session-tokens.interface";
import type { IAccessClaims, IAccessTokenCodec } from "#src/auth/application/interface/session-tokens.interface";
import { errors, jwtVerify, SignJWT } from "jose";
import type { JWTPayload } from "jose";
import { randomUUID } from "node:crypto";

const ACCESS_ALGORITHM = "HS256";
const ACCESS_TYPE = "catalog-access+jwt";
const CompactJwtPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
const UuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;

export interface IAccessJwtConfig {
    readonly issuer: string;
    readonly audience: string;
    readonly activeKid: string;
    readonly signingKeys: ReadonlyMap<string, Uint8Array>;
    readonly accessTtlSeconds: number;
}

function isUuid(value: unknown): value is string {
    return typeof value === "string" && UuidPattern.test(value);
}

function isNumericDate(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export class AccessJwtAdapter implements IAccessTokenCodec {
    private readonly config: IAccessJwtConfig;
    private readonly signingKey: Uint8Array;

    public constructor(config: IAccessJwtConfig) {
        this.config = config;
        const key = config.signingKeys.get(config.activeKid);
        if (!key) throw new Error("Missing active access-token signing key");
        this.signingKey = key;
    }

    public sign(claims: IAccessClaims): Promise<string> {
        const { sessionId, userId, issuedAt, expiresAt } = claims;
        return new SignJWT({ sid: sessionId })
            .setProtectedHeader({ alg: ACCESS_ALGORITHM, typ: ACCESS_TYPE, kid: this.config.activeKid })
            .setIssuer(this.config.issuer)
            .setAudience(this.config.audience)
            .setSubject(userId)
            .setJti(randomUUID())
            .setIssuedAt(issuedAt)
            .setExpirationTime(expiresAt)
            .sign(this.signingKey);
    }

    public async verify(token: string, now: number) {
        if (token.length > MAX_ACCESS_TOKEN_LENGTH || !CompactJwtPattern.test(token)) {
            return { status: "invalid-access" } as const;
        }

        let payload: JWTPayload;
        try {
            ({ payload } = await jwtVerify(
                token,
                ({ alg, typ, kid }) => {
                    const key = kid === undefined ? undefined : this.config.signingKeys.get(kid);
                    if (alg !== ACCESS_ALGORITHM || typ !== ACCESS_TYPE || !key) {
                        throw new errors.JWSInvalid("Unexpected access-token header");
                    }
                    return key;
                },
                {
                    algorithms: [ACCESS_ALGORITHM],
                    issuer: this.config.issuer,
                    audience: this.config.audience,
                    requiredClaims: ["sub", "sid", "jti", "iat", "exp"],
                    currentDate: new Date(now),
                },
            ));
        } catch (error) {
            if (error instanceof errors.JWTExpired) {
                payload = error.payload;
            } else if (error instanceof errors.JOSEError) {
                return { status: "invalid-access" } as const;
            } else {
                throw error;
            }
        }

        const { aud, sub, sid, jti, iat, exp, nbf } = payload;
        const nowSeconds = Math.floor(now / 1_000);
        if (
            aud !== this.config.audience ||
            !isUuid(sub) ||
            !isUuid(sid) ||
            !isUuid(jti) ||
            !isNumericDate(iat) ||
            !isNumericDate(exp) ||
            iat > nowSeconds ||
            exp <= iat ||
            exp - iat > this.config.accessTtlSeconds ||
            (nbf !== undefined && (!isNumericDate(nbf) || nbf > nowSeconds || nbf >= exp))
        ) {
            return { status: "invalid-access" } as const;
        }
        if (exp <= nowSeconds) return { status: "access-expired" } as const;

        return { status: "valid", identity: { userId: sub, sessionId: sid }, expiresAt: exp } as const;
    }
}
