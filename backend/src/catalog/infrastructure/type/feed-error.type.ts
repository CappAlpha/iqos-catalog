export type TFeedErrorCode =
    | "READ_FAILED"
    | "TIMEOUT"
    | "SIZE_LIMIT"
    | "INVALID_REDIRECT"
    | "INVALID_XML"
    | "INVALID_STRUCTURE"
    | "DUPLICATE_VARIANT"
    | "NO_VALID_OFFERS";

export class FeedError extends Error {
    public readonly code: TFeedErrorCode;

    constructor(code: TFeedErrorCode) {
        super(code);
        this.code = code;
    }
}
