import { startSessionCleanup } from "#src/auth/infrastructure/service/session-cleanup.service";
import { expect, it, vi } from "vitest";

const HOUR = 60 * 60 * 1_000;

it("удаляет завершённые цепочки раз в час и ждёт выполняемую очистку при остановке", async () => {
    vi.useFakeTimers();
    const batch = Promise.withResolvers<number>();
    const deleteFinished = vi.fn<() => Promise<number>>().mockReturnValue(batch.promise);
    const stop = startSessionCleanup({ deleteFinished }, vi.fn());
    try {
        await vi.advanceTimersByTimeAsync(HOUR - 1);
        expect(deleteFinished).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(deleteFinished).toHaveBeenCalledWith(Date.now() - 7 * 24 * HOUR, 100);
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(deleteFinished).toHaveBeenCalledTimes(1);

        const stopped = vi.fn();
        const closing = stop().then(stopped);
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(stopped).not.toHaveBeenCalled();

        batch.resolve(1);
        await closing;
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(stopped).toHaveBeenCalledOnce();
        expect(deleteFinished).toHaveBeenCalledTimes(1);
    } finally {
        batch.resolve(0);
        await stop();
        vi.useRealTimers();
    }
});
