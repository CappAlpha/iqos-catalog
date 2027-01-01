import type { IRegistrationRepository } from "#src/auth/application/interface/session-repository.interface";
import type { CredentialsService } from "#src/auth/application/service/credentials.service";
import type { SessionService } from "#src/auth/application/service/session.service";
import type { TSessionChannel } from "#src/auth/domain/type/session.type";

export class AuthService {
    private readonly credentials: CredentialsService;
    private readonly registration: IRegistrationRepository;
    private readonly sessions: SessionService;

    public constructor(
        credentials: CredentialsService,
        registration: IRegistrationRepository,
        sessions: SessionService,
    ) {
        this.credentials = credentials;
        this.registration = registration;
        this.sessions = sessions;
    }

    public async register(username: string, password: string, channel: TSessionChannel) {
        const prepared = await this.credentials.prepareRegistration(username, password);
        if (prepared.status !== "ready") return { status: "invalid-input" } as const;

        return this.registration.writeRegistration(async (transaction) => {
            const result = await prepared.save(transaction.users);
            if (result.status === "duplicate") return { status: "duplicate" } as const;

            await transaction.assignDefaultRole(result.user.id);
            const pair = await this.sessions.createInTransaction(transaction.sessions, result.user.id, channel);
            return { status: "issued", user: result.user, pair } as const;
        });
    }

    public async login(username: string, password: string, channel: TSessionChannel) {
        const user = await this.credentials.verifyCredentials(username, password);
        if (!user) return { status: "invalid-credentials" } as const;

        const pair = await this.sessions.create(user.id, channel);
        return { status: "issued", user, pair } as const;
    }
}
