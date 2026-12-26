export { authorizeAccess } from "#src/authorization/application/service/access-permission.service";
export { AuthorizationService } from "#src/authorization/application/service/authorization.service";
export { bootstrapAdmin, RoleManagementService } from "#src/authorization/application/service/role-management.service";
export { normalizeUserId, Permission } from "#src/authorization/domain/type/authorization.type";
export { createRequirePermission } from "#src/authorization/presentation/handler/require-permission.handler";

export type { IPermissionRepository } from "#src/authorization/application/interface/authorization-repository.interface";
export type { TAccessDenial } from "#src/authorization/application/service/access-permission.service";
export type { TPermission } from "#src/authorization/domain/type/authorization.type";
