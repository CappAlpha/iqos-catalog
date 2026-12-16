import type { IFeedSource } from "#src/catalog/application/interface/feed-source.interface";
import { parseCatalogFeed, type TSkippedRecords } from "#src/catalog/infrastructure/adapter/xml-catalog.adapter";
import { FeedError, type TFeedErrorCode } from "#src/catalog/infrastructure/type/feed-error.type";
import { createReadStream } from "node:fs";

const MAX_REDIRECTS = 3;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

interface IFeedLimits {
    timeoutMs: number;
    maxBytes: number;
}

type TReportFeedIssue = (event: { skipped: TSkippedRecords } | { code: TFeedErrorCode }) => void;

async function readUtf8(chunks: AsyncIterable<Uint8Array>, maxBytes: number): Promise<string> {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parts: string[] = [];
    let bytesRead = 0;

    for await (const chunk of chunks) {
        bytesRead += chunk.byteLength;
        if (bytesRead > maxBytes) throw new FeedError("SIZE_LIMIT");
        parts.push(decoder.decode(chunk, { stream: true }));
    }

    parts.push(decoder.decode());
    return parts.join("");
}

async function requestFeed(url: URL, maxBytes: number, signal: AbortSignal): Promise<string> {
    let currentUrl = url;

    for (let redirects = 0; ; redirects++) {
        const response = await fetch(currentUrl, {
            redirect: "manual",
            cache: "no-store",
            headers: { Accept: "application/xml, text/xml, */*" },
            signal,
        });

        if (redirectStatuses.has(response.status)) {
            await response.body?.cancel();
            const location = response.headers.get("location");
            const nextUrl = location && URL.parse(location, currentUrl.href);
            if (
                !nextUrl ||
                redirects >= MAX_REDIRECTS ||
                nextUrl.origin !== url.origin ||
                nextUrl.username ||
                nextUrl.password
            ) {
                throw new FeedError("INVALID_REDIRECT");
            }
            currentUrl = nextUrl;
            continue;
        }

        if (!response.ok || !response.body) {
            await response.body?.cancel();
            throw new FeedError("READ_FAILED");
        }

        const length = response.headers.get("content-length");
        if (length !== null && Number(length) > maxBytes) {
            await response.body.cancel();
            throw new FeedError("SIZE_LIMIT");
        }

        return readUtf8(response.body, maxBytes);
    }
}

function xmlFeedSource(
    read: (signal: AbortSignal) => Promise<string>,
    timeoutMs: number,
    reportIssue: TReportFeedIssue,
): IFeedSource {
    return {
        async load() {
            const signal = AbortSignal.timeout(timeoutMs);
            let xml: string;
            try {
                xml = await read(signal);
            } catch (error) {
                const code = error instanceof FeedError ? error.code : signal.aborted ? "TIMEOUT" : "READ_FAILED";
                reportIssue({ code });
                return null;
            }

            try {
                return parseCatalogFeed(xml, (skipped) => reportIssue({ skipped }));
            } catch (error) {
                if (!(error instanceof FeedError)) throw error;
                reportIssue({ code: error.code });
                return null;
            }
        },
    };
}

export function createFileFeedSource(file: string, limits: IFeedLimits, reportIssue: TReportFeedIssue): IFeedSource {
    return xmlFeedSource(
        (signal) => readUtf8(createReadStream(file, { signal }), limits.maxBytes),
        limits.timeoutMs,
        reportIssue,
    );
}

export function createRemoteFeedSource(url: string, limits: IFeedLimits, reportIssue: TReportFeedIssue): IFeedSource {
    const trustedUrl = new URL(url);
    return xmlFeedSource((signal) => requestFeed(trustedUrl, limits.maxBytes, signal), limits.timeoutMs, reportIssue);
}
