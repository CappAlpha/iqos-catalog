import { logsM, type IAppLogger } from "@/shared/lib/logger";

import { UNCAT_TITLE, UNCAT_ID } from "../model/constants";
import type { TFeedResult, TCategory, TProduct } from "../model/types";

const SELECTORS = {
  categories: "shop > categories > category",
  offers: "shop > offers > offer",
} as const;

const getText = (el: Element | null | undefined): string | null =>
  el?.textContent?.trim() || null;

const getAttr = (el: Element, name: string): string | null =>
  el.getAttribute(name)?.trim() || null;

const getChildText = (parent: Element, tagName: string): string | null =>
  getText(parent.querySelector(tagName));

const getChildPrice = (parent: Element, tagName: string): number | null => {
  const text = getChildText(parent, tagName);
  if (!text || !/^\d+(?:[.,]\d+)?$/.test(text)) return null;

  const price = Number(text.replace(",", "."));
  return Number.isFinite(price) ? price : null;
};

const getAvailable = (offer: Element): boolean | null => {
  const rawValue = getAttr(offer, "available");
  if (rawValue === null) return true;

  const value = rawValue.toLowerCase();

  if (value === "true") return true;
  if (value === "false") return false;
  return null;
};

const logInvalidProduct = (
  issues: string[],
  offer: Element,
  logger: IAppLogger,
): void => {
  const id = getAttr(offer, "id") ?? "без ID";
  const name = getChildText(offer, "name") ?? "без названия";
  logger.warn(
    `[FEED] Пропущен некорректный товар (id: ${id}, name: "${name}", проблемы: ${issues.join(", ")})`,
  );
};

let decodeTextarea: HTMLTextAreaElement | null = null;

const decodeHtml = (html: string): string => {
  if (!html) return "";
  if (typeof document === "undefined") return html;

  decodeTextarea ??= document.createElement("textarea");
  decodeTextarea.innerHTML = html;
  return decodeTextarea.value;
};

function parseCategories(doc: Document) {
  const categories: TCategory[] = [];
  const categoryTitles = new Map<string, string>();

  for (const category of doc.querySelectorAll(SELECTORS.categories)) {
    const id = getAttr(category, "id");
    const title = getText(category);

    if (!id || !title) continue;

    categories.push({
      id,
      title,
      parentId: getAttr(category, "parentId"),
    });
    categoryTitles.set(id, title);
  }

  return { categories, categoryTitles };
}

function parseOffers(
  offerElements: Iterable<Element>,
  categoryTitles: ReadonlyMap<string, string>,
  logger: IAppLogger,
) {
  const products: TProduct[] = [];
  let hasUncategorizedProducts = false;

  for (const offer of offerElements) {
    const id = getAttr(offer, "id");
    const name = getChildText(offer, "name");
    const available = getAvailable(offer);
    const price = getChildPrice(offer, "price");

    if (!id || !name || available === null || price === null) {
      logInvalidProduct(
        [
          !id && "id",
          !name && "name",
          available === null && "available",
          price === null && "price",
        ].filter((issue): issue is string => Boolean(issue)),
        offer,
        logger,
      );
      continue;
    }

    const categoryId = getChildText(offer, "categoryId");
    const categoryTitle = categoryId
      ? (categoryTitles.get(categoryId) ?? null)
      : UNCAT_TITLE;
    if (!categoryId) hasUncategorizedProducts = true;

    products.push({
      id,
      name,
      available,
      description: decodeHtml(getChildText(offer, "description") ?? ""),
      price,
      currencyId: getChildText(offer, "currencyId"),
      categoryId: categoryId ?? UNCAT_ID,
      categoryTitle,
      pictureUrl: getChildText(offer, "picture"),
      url: getChildText(offer, "url"),
    });
  }

  return { products, hasUncategorizedProducts };
}

export const parseXmlCatalog = (
  xmlText: string,
  logger: IAppLogger = logsM,
): TFeedResult => {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");

  if (doc.querySelector("parsererror")) {
    logger.error("[FEED] Некорректный XML (ошибка парсинга).");
    throw new Error("Некорректный XML (ошибка парсинга).");
  }

  const shop = doc.querySelector("shop");
  if (!shop?.querySelector("offers")) {
    logger.error("[FEED] В XML отсутствует обязательная секция offers.");
    throw new Error("В XML отсутствует обязательная секция offers.");
  }

  const offerElements = doc.querySelectorAll(SELECTORS.offers);
  if (offerElements.length === 0) {
    logger.error("[FEED] В XML отсутствуют товары.");
    throw new Error("В XML отсутствуют товары.");
  }

  const { categories, categoryTitles } = parseCategories(doc);
  const { products, hasUncategorizedProducts } = parseOffers(
    offerElements,
    categoryTitles,
    logger,
  );

  if (products.length === 0) {
    logger.error("[FEED] В XML не найдено ни одного корректного товара.");
    throw new Error("В XML не найдено ни одного корректного товара.");
  }

  if (hasUncategorizedProducts && !categoryTitles.has(UNCAT_ID)) {
    categories.push({ id: UNCAT_ID, title: UNCAT_TITLE, parentId: null });
  }

  return { categories, products };
};
