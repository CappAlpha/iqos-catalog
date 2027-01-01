import type { IPermissionRepository } from "#src/authorization/application/interface/authorization-repository.interface";
import { isPermission } from "#src/authorization/domain/type/authorization.type";

export class AuthorizationService {
    private readonly repository: IPermissionRepository;

    public constructor(repository: IPermissionRepository) {
        this.repository = repository;
    }

    public hasPermission(userId: string, code: string): Promise<boolean> {
        if (!isPermission(code)) return Promise.resolve(false);

        return this.repository.hasPermission(userId, code);
    }
}
