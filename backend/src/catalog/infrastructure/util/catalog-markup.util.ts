import { FeedError } from "#src/catalog/infrastructure/type/feed-error.type";
import { decodeHTML, decodeXML } from "entities";
import sanitizeHtml from "sanitize-html";

const XML_TOKENS =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE\s+yml_catalog\s+SYSTEM\s+(?:"shops\.dtd"|'shops\.dtd')\s*>|<!|&(?:(?:amp|lt|gt|apos|quot|#\d+|#x[\dA-Fa-f]+);)?/gu;

function parseCodePoint(reference: string): number {
    return reference.startsWith("&#x")
        ? Number.parseInt(reference.slice(3, -1), 16)
        : Number.parseInt(reference.slice(2, -1), 10);
}

export function prepareXml(xml: string): string {
    let hasDoctype = false;

    return xml.replace(/\r\n?/gu, "\n").replace(XML_TOKENS, (token, offset: number, document: string) => {
        if (token === "<!" || token === "&") throw new FeedError("INVALID_XML");
        if (token.startsWith("&#")) {
            const code = parseCodePoint(token);
            const isXmlCharacter =
                [9, 10, 13].includes(code) ||
                (code >= 32 && code <= 0xd7ff) ||
                (code >= 0xe000 && code <= 0xfffd) ||
                (code >= 0x10000 && code <= 0x10ffff);
            if (!isXmlCharacter) {
                throw new FeedError("INVALID_XML");
            }
        }
        if (!token.startsWith("<!DOCTYPE")) return token;

        // The feed names a DTD, but its catalog fields never depend on it.
        const prologue = document.slice(0, offset).replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/gu, "");
        if (hasDoctype || prologue.trim()) throw new FeedError("INVALID_XML");
        hasDoctype = true;
        return "";
    });
}

export function decodeXmlText(value: string): string {
    return value.replace(/&(?:amp|lt|gt|apos|quot|#\d+|#x[\dA-Fa-f]+);/gu, (reference) =>
        reference.startsWith("&#") ? String.fromCodePoint(parseCodePoint(reference)) : decodeXML(reference),
    );
}

export function getHttpUrl(value: string | null): string | null {
    if (!value) return null;
    const url = URL.parse(value);
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
    return value;
}

export function sanitizeDescription(value: string | null): string | null {
    if (!value) return null;

    return (
        sanitizeHtml(decodeHTML(value), {
            allowedTags: ["p", "br", "span", "strong", "b", "em", "i", "u", "ul", "ol", "li", "a"],
            allowedAttributes: { a: ["href", "title"] },
            allowedSchemes: ["http", "https"],
            allowProtocolRelative: false,
            nonTextTags: [
                "style",
                "script",
                "textarea",
                "option",
                "xmp",
                "iframe",
                "object",
                "svg",
                "math",
                "template",
            ],
            transformTags: {
                a: (tagName, { href, ...attributes }) => {
                    const url = getHttpUrl(href ?? null);
                    if (url) attributes.href = url;
                    return { tagName, attribs: attributes };
                },
            },
        }).trim() || null
    );
}
