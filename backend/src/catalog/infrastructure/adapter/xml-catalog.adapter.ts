import type { ICatalogFeed, ICategory, IProduct } from "#src/catalog/domain/type/catalog.type";
import { createVariantId } from "#src/catalog/domain/util/catalog.util";
import { FeedError } from "#src/catalog/infrastructure/type/feed-error.type";
import {
    decodeXmlText,
    getHttpUrl,
    prepareXml,
    sanitizeDescription,
} from "#src/catalog/infrastructure/util/catalog-markup.util";
import { Money } from "#src/shared/money/index";
import { XMLParser, XMLValidator } from "fast-xml-parser";

const UNCATEGORIZED_ID = "uncategorized";
const UNCATEGORIZED_TITLE = "Без категории";

const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    parseTagValue: false,
    trimValues: false,
    processEntities: false,
    cdataPropName: "#cdata",
    maxNestedTags: 32,
    attributeValueProcessor: (_name, value) => {
        if (value.includes("<")) throw new FeedError("INVALID_XML");
        return value;
    },
});

type TXmlNode = Record<string, unknown>;
type TRecordIssue = "category" | "productId" | "name" | "price" | "currencyId" | "available";
export type TSkippedRecords = Readonly<Partial<Record<TRecordIssue, number>>>;

function isXmlNode(value: unknown): value is TXmlNode {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getNodes(value: unknown): TXmlNode[] {
    return Array.isArray(value) ? value.filter(isXmlNode) : [];
}

function getTag(nodes: TXmlNode[], tag: string): TXmlNode | undefined {
    const matching = nodes.filter((node) => Object.hasOwn(node, tag));
    return matching.length === 1 ? matching[0] : undefined;
}

function getText(value: unknown): string | null {
    let text = "";
    for (const node of getNodes(value)) {
        if (typeof node["#text"] === "string") {
            text += decodeXmlText(node["#text"]);
        } else if (Object.hasOwn(node, "#cdata")) {
            const raw = getNodes(node["#cdata"])[0]?.["#text"];
            if (typeof raw === "string") text += raw;
        } else {
            return null;
        }
    }
    return text.trim() || null;
}

function getChildText(parent: TXmlNode[], tag: string): string | null {
    return getText(getTag(parent, tag)?.[tag]);
}

function getAttribute(node: TXmlNode, name: string): string | undefined {
    const attributes = node[":@"];
    const value = isXmlNode(attributes) ? attributes[`@_${name}`] : undefined;
    return typeof value === "string" ? decodeXmlText(value.replace(/[\t\n]/gu, " ")).trim() : undefined;
}

function parseCategory(node: TXmlNode): ICategory | null {
    const id = getAttribute(node, "id");
    const title = getText(node.category);
    if (!id || !title) return null;

    return {
        id,
        title: id === UNCATEGORIZED_ID ? UNCATEGORIZED_TITLE : title,
        parentId: getAttribute(node, "parentId") || null,
    };
}

function parseProduct(
    node: TXmlNode,
    categoryTitles: ReadonlyMap<string, string>,
    variantIds: Set<string>,
): IProduct | TRecordIssue {
    const children = getNodes(node.offer);
    const productId = getAttribute(node, "id");
    const name = getChildText(children, "name");
    if (!productId) return "productId";
    if (!name) return "name";

    const variantId = createVariantId(productId, name);
    if (variantIds.has(variantId)) throw new FeedError("DUPLICATE_VARIANT");
    variantIds.add(variantId);

    const price = Money.parseRub(getChildText(children, "price"));
    const currencyId = getChildText(children, "currencyId");
    const availability = getAttribute(node, "available")?.toLowerCase();
    if (price === null) return "price";
    if (currencyId !== "RUB") return "currencyId";
    if (availability !== undefined && availability !== "true" && availability !== "false") return "available";

    const categoryId = getChildText(children, "categoryId") ?? UNCATEGORIZED_ID;
    const categoryTitle =
        categoryId === UNCATEGORIZED_ID ? UNCATEGORIZED_TITLE : (categoryTitles.get(categoryId) ?? null);

    return {
        productId,
        variantId,
        name,
        description: sanitizeDescription(getChildText(children, "description")),
        unitPriceMinor: price.minor,
        currencyId,
        available: availability !== "false",
        categoryId,
        categoryTitle,
        pictureUrl: getHttpUrl(getChildText(children, "picture")),
        url: getHttpUrl(getChildText(children, "url")),
    };
}

function parseXml(xml: string): TXmlNode[] {
    const document = prepareXml(xml);
    if (XMLValidator.validate(document) !== true) throw new FeedError("INVALID_XML");

    try {
        return getNodes(parser.parse(document));
    } catch {
        throw new FeedError("INVALID_XML");
    }
}

export function parseCatalogFeed(xml: string, reportSkipped?: (records: TSkippedRecords) => void): ICatalogFeed {
    const roots = parseXml(xml);
    if (roots.length !== 1) throw new FeedError("INVALID_XML");

    const catalog = getNodes(roots[0]?.yml_catalog);
    const shop = getNodes(getTag(catalog, "shop")?.shop);
    const categorySection = getTag(shop, "categories");
    const offerSection = getTag(shop, "offers");
    if (!categorySection || !offerSection) throw new FeedError("INVALID_STRUCTURE");

    const categories: ICategory[] = [];
    const products: IProduct[] = [];
    const categoryTitles = new Map<string, string>();
    const variantIds = new Set<string>();
    const skipped: Partial<Record<TRecordIssue, number>> = {};

    for (const node of getNodes(categorySection.categories)) {
        if (!Object.hasOwn(node, "category")) continue;

        const category = parseCategory(node);
        if (!category || categoryTitles.has(category.id)) {
            skipped.category = (skipped.category ?? 0) + 1;
            continue;
        }

        categories.push(category);
        categoryTitles.set(category.id, category.title);
    }

    for (const node of getNodes(offerSection.offers)) {
        if (!Object.hasOwn(node, "offer")) continue;

        const product = parseProduct(node, categoryTitles, variantIds);
        if (typeof product === "string") {
            skipped[product] = (skipped[product] ?? 0) + 1;
            continue;
        }
        products.push(product);
    }

    if (Object.keys(skipped).length > 0) reportSkipped?.(skipped);
    if (products.length === 0) throw new FeedError("NO_VALID_OFFERS");

    if (!categoryTitles.has(UNCATEGORIZED_ID) && products.some(({ categoryId }) => categoryId === UNCATEGORIZED_ID)) {
        categories.push({ id: UNCATEGORIZED_ID, title: UNCATEGORIZED_TITLE, parentId: null });
    }

    return { categories, products };
}
