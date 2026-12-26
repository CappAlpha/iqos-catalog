const WINDOW_MS = 60_000;
const MAX_KEYS = 4_096;

interface IWindow {
    readonly expiresAt: number;
    count: number;
}

export function createAuthRateLimit(maxRequests: number, clock = () => performance.now()) {
    const windows = new Map<string, IWindow>();

    return (key: string) => {
        const now = clock();
        for (const [expiredKey, window] of windows) {
            if (window.expiresAt > now) break;
            windows.delete(expiredKey);
        }

        const wait = (expiresAt: number) => Math.ceil((expiresAt - now) / 1_000);
        const window = windows.get(key);
        if (window) {
            if (window.count >= maxRequests) return wait(window.expiresAt);
            window.count++;
            return 0;
        }

        // Keep active limits in force even when clients try to fill the map with fresh keys.
        const oldest = windows.values().next().value;
        if (oldest && windows.size >= MAX_KEYS) return wait(oldest.expiresAt);

        windows.set(key, { count: 1, expiresAt: now + WINDOW_MS });
        return 0;
    };
}
