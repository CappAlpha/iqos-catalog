import { createFileFeedSource, createRemoteFeedSource } from "#src/catalog/infrastructure/adapter/feed-source.adapter";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

const ValidFeed = `<yml_catalog><shop><categories/><offers><offer id="a"><name>A</name>
    <price>1,5</price><currencyId>RUB</currencyId></offer></offers></shop></yml_catalog>`;
const limits = { maxBytes: 512, timeoutMs: 1_000 };

describe("Источники фида", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("ограничивает размер распакованного потока даже без Content-Length", async () => {
        const cancel = vi.fn();
        const body = new ReadableStream({
            start(controller) {
                controller.enqueue(new Uint8Array(300));
                controller.enqueue(new Uint8Array(300));
            },
            cancel,
        });
        const fetchXml = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
        vi.stubGlobal("fetch", fetchXml);
        const report = vi.fn();

        const loaded = await createRemoteFeedSource("https://feed.example/catalog.xml", limits, report).load();

        expect(loaded).toBeNull();
        expect(report).toHaveBeenCalledWith({ code: "SIZE_LIMIT" });
        expect(cancel).toHaveBeenCalledOnce();
    });

    it("ограничивает размер серверного файла", async () => {
        const path = new URL("../../../../assets/feed/mindbox_feed.xml", import.meta.url);
        const report = vi.fn();

        const loaded = await createFileFeedSource(fileURLToPath(path), limits, report).load();

        expect(loaded).toBeNull();
        expect(report).toHaveBeenCalledWith({ code: "SIZE_LIMIT" });
    });

    it("возвращает сбой при таймауте посреди чтения ответа", async () => {
        const fetchXml = vi.fn<typeof fetch>((_url, init) => {
            const body = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode("<yml_catalog>"));
                    init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), {
                        once: true,
                    });
                },
            });
            return Promise.resolve(new Response(body));
        });
        vi.stubGlobal("fetch", fetchXml);
        const report = vi.fn();

        const loaded = await createRemoteFeedSource(
            "https://feed.example/catalog.xml",
            { ...limits, timeoutMs: 30 },
            report,
        ).load();

        expect(loaded).toBeNull();
        expect(report).toHaveBeenCalledWith({ code: "TIMEOUT" });
    });

    it("проходит относительное перенаправление и проверяет каждый следующий адрес", async () => {
        const fetchXml = vi
            .fn<typeof fetch>()
            .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: "/next" } }))
            .mockResolvedValueOnce(new Response(ValidFeed))
            .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: "/next" } }))
            .mockResolvedValueOnce(
                new Response(null, { status: 302, headers: { Location: "https://other.example/feed" } }),
            );
        vi.stubGlobal("fetch", fetchXml);
        const report = vi.fn();
        const source = createRemoteFeedSource("https://feed.example/catalog.xml", limits, report);

        const accepted = await source.load();
        const rejected = await source.load();

        expect(accepted?.products[0]?.unitPriceMinor).toBe(150);
        expect(rejected).toBeNull();
        expect(report).toHaveBeenCalledWith({ code: "INVALID_REDIRECT" });
        expect(fetchXml.mock.calls.map(([url]) => (url instanceof URL ? url.href : url))).toEqual([
            "https://feed.example/catalog.xml",
            "https://feed.example/next",
            "https://feed.example/catalog.xml",
            "https://feed.example/next",
        ]);
    });
});
