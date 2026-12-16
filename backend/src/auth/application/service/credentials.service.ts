import type { IPasswordHasher } from "#src/auth/application/interface/password-hasher.interface";
import { isPasswordLengthAllowed } from "#src/auth/domain/util/password.util";
import { normalizeUsername } from "#src/users/index";
import type {
    IUser,
    IUserCredentialsRepository,
    IUserRegistrationRepository,
    TCreateUserResult,
} from "#src/users/index";

type TPrepareRegistrationResult =
    | { readonly status: "invalid-username" | "invalid-password" | "common-password" }
    | { readonly status: "ready"; save(repository: IUserRegistrationRepository): Promise<TCreateUserResult> };

interface ICredentialsDependencies {
    readonly users: IUserCredentialsRepository;
    readonly hasher: IPasswordHasher;
    readonly isCommonPassword: (password: string) => boolean;
    readonly now: () => Date;
    readonly newUserId: () => string;
}

export class CredentialsService {
    private readonly dependencies: ICredentialsDependencies;

    public constructor(dependencies: ICredentialsDependencies) {
        this.dependencies = dependencies;
    }

    public async prepareRegistration(usernameInput: string, password: string): Promise<TPrepareRegistrationResult> {
        const username = normalizeUsername(usernameInput);
        if (!username) return { status: "invalid-username" };
        if (!isPasswordLengthAllowed(password)) return { status: "invalid-password" };
        if (this.dependencies.isCommonPassword(password)) return { status: "common-password" };

        const passwordHash = await this.dependencies.hasher.hash(password);
        const id = this.dependencies.newUserId();

        return {
            status: "ready",
            save: (repository) => {
                const timestamp = this.dependencies.now().toISOString();
                return repository.create({ ...username, passwordHash, id, createdAt: timestamp, updatedAt: timestamp });
            },
        };
    }

    public async verifyCredentials(usernameInput: string, password: string): Promise<IUser | null> {
        if (!isPasswordLengthAllowed(password)) return null;

        const { users, hasher, now } = this.dependencies;
        const username = normalizeUsername(usernameInput);
        const credentials = username ? await users.findCredentials(username.usernameKey) : null;
        const verified = await hasher.verify(password, credentials?.passwordHash ?? null);
        if (!credentials || verified === "invalid") return null;

        const { user, passwordHash } = credentials;
        if (verified === "rehash") {
            const replacement = await hasher.hash(password);
            const updatedAt = now().toISOString();
            if (await users.replacePasswordHash(user.id, passwordHash, replacement, updatedAt)) {
                return { ...user, updatedAt };
            }
        }

        return user;
    }
}
