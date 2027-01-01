import { parseCatalogFeed } from "#src/catalog/infrastructure/adapter/xml-catalog.adapter";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";

function feed(offers: string, categories = ""): string {
    return `<yml_catalog><shop><categories>${categories}</categories><offers>${offers}</offers></shop></yml_catalog>`;
}

function offer(id: string, price: string): string {
    return `<offer id="${id}"><name>${id}</name><price>${price}</price><currencyId>RUB</currencyId></offer>`;
}

describe("Разбор XML каталога", () => {
    it("сохраняет контрольные данные и разные варианты с одинаковым исходным ID", async () => {
        const path = new URL("../../../../assets/feed/mindbox_feed.xml", import.meta.url);
        const reportSkipped = vi.fn();
        const { products, categories } = parseCatalogFeed(await readFile(path, "utf8"), reportSkipped);

        expect(reportSkipped).not.toHaveBeenCalled();
        expect(categories).toHaveLength(36);
        expect(products).toHaveLength(259);
        expect(new Set(products.map(({ productId }) => productId)).size).toBe(212);
        expect(new Set(products.map(({ variantId }) => variantId)).size).toBe(259);
        expect(products.filter(({ available }) => !available)).toHaveLength(22);
        expect(products.filter(({ pictureUrl }) => pictureUrl === null)).toHaveLength(28);
        expect(products.filter(({ categoryId }) => categoryId === "uncategorized")).toHaveLength(8);
        expect(products.filter(({ productId }) => productId === "BV004454")).toEqual([
            expect.objectContaining({
                variantId: "v1_7a1a08c76f43e2544ba26e5530c368ba1f0a7e1a999788260d3b90ffbef791ee",
                unitPriceMinor: 21000,
            }),
            expect.objectContaining({
                variantId: "v1_48d800ab41c7b347f4a23ec2729432546efc7bd7598a71262e14b71e9d97ca56",
                unitPriceMinor: 200000,
            }),
        ]);
    });

    it("читает одиночные элементы и сохраняет строки, CDATA и безопасное форматирование", () => {
        const xml = feed(
            `<offer id="0007" available="false"><name>Модель &#x41;<![CDATA[ & B]]></name>
                <price>19,99</price><currencyId>RUB</currencyId><categoryId>0042</categoryId>
                <description><![CDATA[&lt;p style=&quot;color:red&quot;&gt;A&nbsp;&lt;strong&gt;B&lt;/strong&gt;&lt;br&gt;
                    &lt;a href=&quot;https://example.test/one&quot; onclick=&quot;marker&quot;&gt;C&lt;/a&gt;
                    &lt;a href=&quot;ftp://example.test/two&quot;&gt;D&lt;/a&gt;
                    &lt;script&gt;marker&lt;/script&gt;&lt;/p&gt;]]></description>
                <url>https://example.test/item?a=1&amp;b=2</url></offer>`,
            '<category id="0042" parentId="0001">Техника &amp; аксессуары</category>',
        );

        const { products, categories } = parseCatalogFeed(xml);

        expect(categories).toEqual([{ id: "0042", title: "Техника & аксессуары", parentId: "0001" }]);
        expect(products[0]).toMatchObject({
            productId: "0007",
            name: "Модель A & B",
            available: false,
            unitPriceMinor: 1999,
            categoryId: "0042",
            categoryTitle: "Техника & аксессуары",
            pictureUrl: null,
            url: "https://example.test/item?a=1&b=2",
        });
        const description = products[0]?.description;
        expect(description).toContain("<p>A\u00a0<strong>B</strong><br />");
        expect(description).toContain('<a href="https://example.test/one">C</a>');
        expect(description).toContain("<a>D</a>");
        expect(description).not.toMatch(/marker|style|onclick|script|ftp/u);
    });

    it("сохраняет циклические ссылки и одинаковые заголовки и добавляет одну группу для пропусков", () => {
        const xml = feed(
            `${offer("a", "0")}${offer("b", "0.01")}${offer("c", "0.1").replace("</offer>", "<categoryId>003</categoryId></offer>")}`,
            '<category id="001" parentId="002">Каталог</category><category id="002" parentId="001">Каталог</category>',
        );

        const { categories, products } = parseCatalogFeed(xml);

        expect(categories).toEqual([
            { id: "001", title: "Каталог", parentId: "002" },
            { id: "002", title: "Каталог", parentId: "001" },
            { id: "uncategorized", title: "Без категории", parentId: null },
        ]);
        expect(products.map(({ categoryId, categoryTitle }) => [categoryId, categoryTitle])).toEqual([
            ["uncategorized", "Без категории"],
            ["uncategorized", "Без категории"],
            ["003", null],
        ]);
        expect(products.every(({ available }) => available)).toBe(true);
    });

    it("пропускает некорректные записи и считает причины, сохраняя точную верхнюю границу цены", () => {
        const invalidPrices = ["-1", "1.001", "1e2", "1,2.3", "90071992547409.92"];
        const invalidCurrency = offer("currency", "1").replace("RUB", "USD");
        const invalidAvailability = offer("availability", "1").replace("<offer ", '<offer available="" ');
        const reportSkipped = vi.fn();
        const xml = feed(
            invalidPrices.map((price, index) => offer(`invalid-${index}`, price)).join("") +
                invalidCurrency +
                invalidAvailability +
                offer("valid", "90071992547409.91"),
        );

        const { products } = parseCatalogFeed(xml, reportSkipped);

        expect(products.map(({ unitPriceMinor }) => unitPriceMinor)).toEqual([Number.MAX_SAFE_INTEGER]);
        expect(reportSkipped).toHaveBeenCalledWith({ price: 5, currencyId: 1, available: 1 });
    });

    it.each([
        ["пустой файл", "", "INVALID_XML"],
        ["незакрытые теги", "<yml_catalog><shop>", "INVALID_XML"],
        ["два корня", `<empty/>${feed(offer("a", "1"))}`, "INVALID_XML"],
        ["чужой DTD", `<!DOCTYPE yml_catalog SYSTEM "other.dtd">${feed(offer("a", "1"))}`, "INVALID_XML"],
        ["объявление внутри DTD", `<!DOCTYPE yml_catalog []>${feed(offer("a", "1"))}`, "INVALID_XML"],
        ["необъявленная сущность", feed(offer("a", "1").replace(">a<", ">&unknown;<")), "INVALID_XML"],
        ["без категорий", "<yml_catalog><shop><offers/></shop></yml_catalog>", "INVALID_STRUCTURE"],
        ["пустой список предложений", feed(""), "NO_VALID_OFFERS"],
        ["все цены некорректны", feed(offer("a", "-1")), "NO_VALID_OFFERS"],
        ["неоднозначный вариант", feed(offer("a", "1") + offer("a", "2")), "DUPLICATE_VARIANT"],
    ])("отклоняет снимок, если обнаружен %s", (_reason, xml, code) => {
        expect(() => parseCatalogFeed(xml)).toThrow(code);
    });
});
