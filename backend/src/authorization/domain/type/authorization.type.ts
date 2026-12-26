export const Permission = {
    OrdersCreate: "orders.create",
    OrdersReadOwn: "orders.read.own",
    RolesAssign: "roles.assign",
} as const;

export type TPermission = (typeof Permission)[keyof typeof Permission];

export function isPermission(value: string): value is TPermission {
    return Object.values<string>(Permission).includes(value);
}

export function normalizeUserId(value: string): string | null {
    const isUuid = value.length === 36 && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(value);
    return isUuid ? value.toLowerCase() : null;
}

export type TRoleAction = "assign" | "revoke";

export type TRoleDenial =
    | "invalid-session"
    | "permission-denied"
    | "role-not-assignable"
    | "invalid-target"
    | "self-change"
    | "last-admin"
    | "admin-already-exists";

export interface IRoleAudit {
    readonly id: string;
    readonly operationId: string;
    readonly createdAt: number;
    readonly actorKind: "local-operator" | "user";
    readonly actorUserId: string | null;
    readonly targetUserId: string | null;
    readonly action: TRoleAction;
    readonly roleCode: "user" | "admin" | null;
    readonly reason: TRoleDenial | null;
}
