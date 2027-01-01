export class OrderStorageBusyError extends Error {
    public constructor(cause: unknown) {
        super("The order database is temporarily busy", { cause });
    }
}
