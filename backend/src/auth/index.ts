export { AuthService } from "#src/auth/application/service/auth.service";
export { CredentialsService } from "#src/auth/application/service/credentials.service";
export { SessionService } from "#src/auth/application/service/session.service";
export { AccessJwtAdapter } from "#src/auth/infrastructure/adapter/access-jwt.adapter";
export {
    Argon2idPasswordAdapter,
    PasswordHasherBusyError,
} from "#src/auth/infrastructure/adapter/argon2id-password.adapter";
export { loadCommonPasswordCheck } from "#src/auth/infrastructure/adapter/common-passwords.adapter";
export { refreshTokenCodec } from "#src/auth/infrastructure/adapter/refresh-token.adapter";
export { SqliteSessionRepository } from "#src/auth/infrastructure/repository/sqlite-session.repository";
export { startSessionCleanup } from "#src/auth/infrastructure/service/session-cleanup.service";
export {
    authenticateAccess,
    checkAccess,
    sendAccessError,
} from "#src/auth/presentation/handler/access-authentication.handler";
export { sendAuthError } from "#src/auth/presentation/handler/auth-error.handler";
export { AUTH_PREFIX, getAuthPathChannel } from "#src/auth/presentation/config/auth-paths.config";
export { authRoutes } from "#src/auth/presentation/route/auth.route";

export type {
    IRegistrationRepository,
    ISessionTransaction,
} from "#src/auth/application/interface/session-repository.interface";
