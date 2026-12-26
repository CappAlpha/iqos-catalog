import { DBError } from "objection";

const DatabaseUnavailablePattern =
    /^SQLITE_(?:BUSY|LOCKED|CANTOPEN|IOERR|READONLY|FULL|CORRUPT|NOTADB|PROTOCOL)(?:_|$)/u;

export function getSqliteError(error: unknown): { code: string; message: string } | null {
    const nativeError: unknown = error instanceof DBError ? error.nativeError : error;
    if (nativeError instanceof Error && "code" in nativeError && typeof nativeError.code === "string") {
        return { code: nativeError.code, message: nativeError.message };
    }

    return null;
}

export function isSqliteUniqueConstraint(error: unknown, columns: string): boolean {
    const sqliteError = getSqliteError(error);
    return (
        sqliteError?.code === "SQLITE_CONSTRAINT_UNIQUE" &&
        sqliteError.message.endsWith(`UNIQUE constraint failed: ${columns}`)
    );
}

export function isSqliteUnavailable(error: unknown): boolean {
    if (error instanceof Error && error.name === "KnexTimeoutError") return true;

    const code = getSqliteError(error)?.code;
    return code !== undefined && DatabaseUnavailablePattern.test(code);
}
