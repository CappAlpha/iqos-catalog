import type { ICatalogAvailability, ICatalogPage } from "#src/catalog/domain/type/catalog.type";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const BackendRoot = resolve(import.meta.dirname, "..");
const WorkspaceRoot = resolve(BackendRoot, "..");
const Main = join(BackendRoot, "build", "main.js");
const Migrations = join(BackendRoot, "build", "db.js");
const HOST = "127.0.0.1";
const IS_WINDOWS = process.platform === "win32";
const WindowsShutdown = "data:text/javascript,process.once('disconnect',()=>process.emit('SIGTERM','SIGTERM'))";

async function getLoopbackPort() {
    const listener = createServer().listen(0, HOST);
    await once(listener, "listening");
    const address = listener.address();
    assert.ok(address && typeof address === "object");
    const closed = once(listener, "close");
    listener.close();
    await closed;
    return address.port;
}

async function withServer(cwd: string, env: NodeJS.ProcessEnv, check: (baseUrl: string) => Promise<void>) {
    const child = spawn(process.execPath, [...(IS_WINDOWS ? ["--import", WindowsShutdown] : []), Main], {
        cwd,
        env,
        stdio: IS_WINDOWS ? ["ignore", "ignore", "inherit", "ipc"] : ["ignore", "ignore", "inherit"],
        windowsHide: true,
    });
    const baseUrl = `http://${HOST}:${env.PORT}`;
    await once(child, "spawn");

    try {
        await waitForHealth(child, baseUrl);
        await check(baseUrl);
    } finally {
        await stopServer(child);
    }
}

async function waitForHealth(child: ChildProcess, baseUrl: string) {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
        const response = await fetch(`${baseUrl}/api/health`, {
            headers: { connection: "close" },
            signal: AbortSignal.timeout(500),
        }).catch(() => null);
        if (response?.ok) {
            assert.deepEqual(await response.json(), { status: "ok" });
            return;
        }
        await response?.body?.cancel();
        await delay(50);
    }
    assert.fail("Собранный сервер не прошёл проверку /api/health");
}

async function stopServer(child: ChildProcess) {
    if (child.exitCode !== null || child.signalCode !== null) {
        assert.ok(child.exitCode === 0 && child.signalCode === null, "Сервер завершился с ошибкой");
        return;
    }

    const exited = once(child, "exit", { signal: AbortSignal.timeout(5_000) });
    if (IS_WINDOWS) child.disconnect();
    else child.kill("SIGTERM");

    try {
        await exited;
        assert.equal(child.exitCode, 0, "Сервер завершился с ошибкой");
    } catch (error) {
        if (child.exitCode === null && child.signalCode === null) {
            const forcedExit = once(child, "exit");
            child.kill("SIGKILL");
            await forcedExit;
        }
        throw error;
    }
}

async function nativeAuth(baseUrl: string, action: string, body: object, status: number) {
    const response = await fetch(`${baseUrl}/api/auth/native/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-proto": "https", connection: "close" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, status, `Ответ native/${action}`);
    const data: unknown = await response.json();
    return data;
}

async function checkLocalCatalog(baseUrl: string) {
    const request = {
        headers: { connection: "close" },
        signal: AbortSignal.timeout(5_000),
    };
    const [first, second] = await Promise.all([
        fetch(`${baseUrl}/api/catalog`, request),
        fetch(`${baseUrl}/api/catalog?page=2`, request),
    ]);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const firstPage = (await first.json()) as ICatalogPage;
    const secondPage = (await second.json()) as ICatalogPage;
    assert.equal(firstPage.source, "local");
    assert.equal(firstPage.groups.length, 12);
    assert.equal(secondPage.groups.length, 12);
    assert.deepEqual(secondPage.pagination, { ...firstPage.pagination, page: 2 });
    const firstPageIds = new Set(firstPage.groups.map(({ id }) => id));
    assert.ok(secondPage.groups.every(({ id }) => !firstPageIds.has(id)));

    const variantId = secondPage.groups[0]?.variants[0].variantId;
    assert.ok(variantId);
    const availability = await fetch(`${baseUrl}/api/catalog/availability`, {
        ...request,
        method: "POST",
        headers: { ...request.headers, "content-type": "application/json" },
        body: JSON.stringify({ variantIds: [variantId], productIds: [] }),
    });
    assert.equal(availability.status, 200);
    const verified = (await availability.json()) as ICatalogAvailability;
    assert.equal(verified.catalogVersion, secondPage.catalogVersion);
    assert.deepEqual(
        verified.products.map((product) => product.variantId),
        [variantId],
    );
}

function refreshToken(data: unknown) {
    if (typeof data === "object" && data && "refreshToken" in data && typeof data.refreshToken === "string") {
        return data.refreshToken;
    }
    assert.fail("API не вернул refresh-токен");
}

await test("собранный API применяет миграции, читает XML и восстанавливает сессию после перезапуска", async () => {
    const directory = await mkdtemp(join(BackendRoot, ".sqlite-test-"));
    const sqlitePath = join(basename(directory), "catalog.sqlite");
    const kid = "delivery-test";
    const env: NodeJS.ProcessEnv = {
        HOST,
        CATALOG_MODE: "local",
        SQLITE_PATH: sqlitePath,
        LOG_LEVEL: "silent",
        AUTH_TRUST_LOOPBACK_PROXY: "true",
        AUTH_ISSUER: kid,
        AUTH_AUDIENCE: "catalog-delivery",
        AUTH_ACTIVE_KID: kid,
        AUTH_SIGNING_KEYS: JSON.stringify([{ kid, key: randomBytes(32).toString("base64url") }]),
    };
    const credentials = { username: "DeliveryBuyer", password: randomBytes(24).toString("base64url") };

    try {
        execFileSync(process.execPath, [Migrations, "migrate"], { cwd: WorkspaceRoot, env, timeout: 10_000 });
        execFileSync(process.execPath, [Migrations, "rollback"], { cwd: BackendRoot, env, timeout: 10_000 });
        execFileSync(process.execPath, [Migrations, "migrate"], { cwd: BackendRoot, env, timeout: 10_000 });

        assert.throws(
            () =>
                execFileSync(process.execPath, [Main], {
                    cwd: WorkspaceRoot,
                    env: { ...env, AUTH_SIGNING_KEYS: "[]" },
                    timeout: 10_000,
                    stdio: "pipe",
                }),
            /AUTH_SIGNING_KEYS/u,
        );
        env.PORT = String(await getLoopbackPort());

        let token = "";
        await withServer(WorkspaceRoot, env, async (baseUrl) => {
            await checkLocalCatalog(baseUrl);
            token = refreshToken(await nativeAuth(baseUrl, "register", credentials, 201));
        });

        await withServer(BackendRoot, env, async (baseUrl) => {
            await checkLocalCatalog(baseUrl);
            await nativeAuth(baseUrl, "login", credentials, 200);
            const rotated = refreshToken(await nativeAuth(baseUrl, "refresh", { refreshToken: token }, 200));
            assert.ok(rotated !== token, "Сервер повторно выдал использованный refresh-токен");
            await nativeAuth(baseUrl, "refresh", { refreshToken: token }, 401);
            await nativeAuth(baseUrl, "refresh", { refreshToken: rotated }, 401);
        });
    } finally {
        for (const suffix of ["", "-shm", "-wal", "-journal"]) {
            await rm(join(BackendRoot, sqlitePath + suffix), { force: true });
        }
        await rmdir(directory);
    }
});
