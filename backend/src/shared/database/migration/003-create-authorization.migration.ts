import type { Knex } from "knex";

export async function up(database: Knex): Promise<void> {
    await database.raw(`
        CREATE TABLE roles (
            id INTEGER PRIMARY KEY,
            code TEXT NOT NULL UNIQUE
        ) STRICT
    `);
    await database.raw(`
        CREATE TABLE permissions (
            id INTEGER PRIMARY KEY,
            code TEXT NOT NULL UNIQUE
        ) STRICT
    `);
    await database.raw(`
        CREATE TABLE user_roles (
            user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
            role_id INTEGER NOT NULL REFERENCES roles (id) ON DELETE RESTRICT,
            PRIMARY KEY (user_id, role_id)
        ) STRICT
    `);
    await database.raw("CREATE INDEX user_roles_role_id_user_id ON user_roles (role_id, user_id)");
    await database.raw(`
        CREATE TABLE role_permissions (
            role_id INTEGER NOT NULL REFERENCES roles (id) ON DELETE RESTRICT,
            permission_id INTEGER NOT NULL REFERENCES permissions (id) ON DELETE RESTRICT,
            PRIMARY KEY (role_id, permission_id)
        ) STRICT
    `);
    await database.raw(`
        CREATE TABLE role_audit (
            id TEXT PRIMARY KEY NOT NULL,
            created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
            actor_kind TEXT NOT NULL CHECK (actor_kind IN ('local-operator', 'user')),
            actor_user_id TEXT,
            target_user_id TEXT,
            action TEXT NOT NULL CHECK (action IN ('assign', 'revoke')),
            role_code TEXT CHECK (role_code IN ('user', 'admin')),
            operation_id TEXT NOT NULL UNIQUE,
            outcome TEXT NOT NULL CHECK (outcome IN ('changed', 'denied')),
            reason TEXT,
            CHECK (actor_kind <> 'local-operator' OR actor_user_id IS NULL),
            CHECK (outcome <> 'changed' OR (target_user_id IS NOT NULL AND role_code IS NOT NULL)),
            CHECK (outcome <> 'changed' OR actor_kind <> 'user' OR actor_user_id IS NOT NULL),
            CHECK ((outcome = 'denied') = (reason IS NOT NULL))
        ) STRICT
    `);

    await database("roles").insert([{ code: "user" }, { code: "admin" }]);
    await database("permissions").insert([
        { code: "orders.create" },
        { code: "orders.read.own" },
        { code: "roles.assign" },
    ]);
    await database.raw(`
        INSERT INTO role_permissions (role_id, permission_id)
        SELECT roles.id, permissions.id
        FROM roles CROSS JOIN permissions
        WHERE (roles.code = 'user' AND permissions.code IN ('orders.create', 'orders.read.own'))
           OR (roles.code = 'admin' AND permissions.code = 'roles.assign')
    `);
    await database.raw(`
        INSERT INTO user_roles (user_id, role_id)
        SELECT users.id, roles.id FROM users CROSS JOIN roles WHERE roles.code = 'user'
    `);
}

export async function down(database: Knex): Promise<void> {
    const audit = await database("role_audit").first<{ id: string }>("id");
    const additionalRole = await database("user_roles")
        .join("roles", "roles.id", "user_roles.role_id")
        .whereNot("roles.code", "user")
        .first<{ user_id: string }>("user_roles.user_id");
    if (audit || additionalRole) {
        throw new Error("Migration 003 cannot be rolled back with role audit history or additional role assignments");
    }

    await database.schema.dropTable("role_audit");
    await database.schema.dropTable("role_permissions");
    await database.schema.dropTable("user_roles");
    await database.schema.dropTable("permissions");
    await database.schema.dropTable("roles");
}
