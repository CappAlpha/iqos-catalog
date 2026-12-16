import { isSqliteUniqueConstraint } from "#src/shared/database/index";
import type {
    INewUser,
    IUserCredentialsRepository,
    IUserRegistrationRepository,
    IUserRepository,
    TCreateUserResult,
} from "#src/users/application/interface/user-repository.interface";
import type { IUser } from "#src/users/domain/type/user.type";
import type { Knex } from "knex";

interface IUserRow {
    id: string;
    username: string;
    username_key: string;
    password_hash: string;
    created_at: string;
    updated_at: string;
}

const ProfileColumns = ["id", "username", "created_at", "updated_at"] as const;

function toUser(row: Pick<IUserRow, (typeof ProfileColumns)[number]>): IUser {
    return { id: row.id, username: row.username, createdAt: row.created_at, updatedAt: row.updated_at };
}

export class SqliteUserRepository implements IUserRepository, IUserRegistrationRepository, IUserCredentialsRepository {
    private readonly database: Knex;

    public constructor(database: Knex) {
        this.database = database;
    }

    public async findById(id: string): Promise<IUser | null> {
        const row = await this.database<IUserRow>("users")
            .where({ id })
            .first(...ProfileColumns);
        return row ? toUser(row) : null;
    }

    public async create(user: INewUser): Promise<TCreateUserResult> {
        const row: IUserRow = {
            id: user.id,
            username: user.username,
            username_key: user.usernameKey,
            password_hash: user.passwordHash,
            created_at: user.createdAt,
            updated_at: user.updatedAt,
        };

        try {
            await this.database<IUserRow>("users").insert(row);
        } catch (error) {
            if (isSqliteUniqueConstraint(error, "users.username_key")) return { status: "duplicate" };

            throw error;
        }

        return { status: "created", user: toUser(row) };
    }

    public async findCredentials(usernameKey: string) {
        const row = await this.database<IUserRow>("users")
            .where({ username_key: usernameKey })
            .first(...ProfileColumns, "password_hash");
        return row ? { user: toUser(row), passwordHash: row.password_hash } : null;
    }

    public async replacePasswordHash(id: string, previousHash: string, passwordHash: string, updatedAt: string) {
        const updated = await this.database<IUserRow>("users")
            .where({ id, password_hash: previousHash })
            .update({ password_hash: passwordHash, updated_at: updatedAt });
        return updated === 1;
    }
}
