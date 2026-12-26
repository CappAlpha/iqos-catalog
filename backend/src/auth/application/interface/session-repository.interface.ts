import type { IAccessIdentity, ISession, TSessionRevokeReason } from "#src/auth/domain/type/session.type";
import type { IUser, IUserRegistrationRepository } from "#src/users/index";

export interface IRefreshGeneration {
    readonly id: string;
    readonly hash: string;
    readonly issuedAt: number;
    readonly expiresAt: number;
}

export interface IStoredRefresh {
    readonly session: ISession;
    readonly user: Pick<IUser, "id" | "username">;
    readonly usedAt: number | null;
    readonly expiresAt: number;
}

export interface ISessionTransaction {
    findSession(identity: IAccessIdentity): Promise<ISession | null>;
    findRefresh(hash: string): Promise<IStoredRefresh | null>;
    create(session: ISession, refresh: IRefreshGeneration): Promise<void>;
    rotate(session: ISession, usedHash: string, refresh: IRefreshGeneration): Promise<boolean>;
    revoke(sessionId: string, now: number, reason: TSessionRevokeReason): Promise<void>;
    revokeAll(userId: string, now: number): Promise<void>;
}

export interface ISessionRepository {
    findSession(identity: IAccessIdentity): Promise<ISession | null>;
    write<T>(operation: (transaction: ISessionTransaction) => Promise<T>): Promise<T>;
    deleteFinished(before: number, limit: number): Promise<number>;
}

export interface IRegistrationRepository {
    writeRegistration<T>(
        operation: (users: IUserRegistrationRepository, sessions: Pick<ISessionTransaction, "create">) => Promise<T>,
    ): Promise<T>;
}
