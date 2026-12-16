import type { IUser } from "#src/users/domain/type/user.type";

export interface IUserRepository {
    findById(id: string): Promise<IUser | null>;
}

export interface INewUser extends IUser {
    readonly usernameKey: string;
    readonly passwordHash: string;
}

export type TCreateUserResult = { readonly status: "created"; readonly user: IUser } | { readonly status: "duplicate" };

export interface IUserRegistrationRepository {
    create(user: INewUser): Promise<TCreateUserResult>;
}

export interface IUserCredentialsRepository {
    findCredentials(usernameKey: string): Promise<{ readonly user: IUser; readonly passwordHash: string } | null>;
    replacePasswordHash(id: string, previousHash: string, passwordHash: string, updatedAt: string): Promise<boolean>;
}
