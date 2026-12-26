export type TSessionChannel = "web" | "native";

export type TSessionRevokeReason = "logout" | "logout-all" | "refresh-reuse" | "role-changed";

export interface IAccessIdentity {
    readonly sessionId: string;
    readonly userId: string;
}

export interface ISession extends IAccessIdentity {
    readonly channel: TSessionChannel;
    readonly createdAt: number;
    readonly lastRefreshedAt: number;
    readonly idleExpiresAt: number;
    readonly absoluteExpiresAt: number;
    readonly revokedAt: number | null;
}

export function isSessionActive(session: ISession, now: number): boolean {
    return session.revokedAt === null && now < session.idleExpiresAt && now < session.absoluteExpiresAt;
}
