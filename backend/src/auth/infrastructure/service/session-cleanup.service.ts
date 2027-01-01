import type { ISessionRepository } from "#src/auth/application/interface/session-repository.interface";

const CLEANUP_INTERVAL_MS = 60 * 60 * 1_000;
const SESSION_RETENTION_MS = 7 * 24 * CLEANUP_INTERVAL_MS;
const CLEANUP_BATCH_SIZE = 100;

export function startSessionCleanup(repository: Pick<ISessionRepository, "deleteFinished">, reportFailure: () => void) {
    let pending: Promise<void> | undefined;
    const timer = setInterval(() => {
        if (pending) return;

        pending = repository
            .deleteFinished(Date.now() - SESSION_RETENTION_MS, CLEANUP_BATCH_SIZE)
            .then(() => undefined, reportFailure)
            .finally(() => {
                pending = undefined;
            });
    }, CLEANUP_INTERVAL_MS);
    timer.unref();

    return async () => {
        clearInterval(timer);
        await pending;
    };
}
