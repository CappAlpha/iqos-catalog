import { createElement, useMemo, type ReactNode } from "react";

const TextElements = new Set([
  "p",
  "span",
  "b",
  "strong",
  "em",
  "i",
  "u",
  "ul",
  "ol",
  "li",
]);

interface IProductDescriptionProps {
  description: string;
}

function renderDescription(html: string): ReactNode[] {
  const template = document.createElement("template");
  template.innerHTML = html;

  const render = (node: ChildNode, index: number): ReactNode => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (
      !(node instanceof Element) ||
      node.namespaceURI !== "http://www.w3.org/1999/xhtml"
    )
      return null;

    const tag = node.localName;
    if (tag === "br") return <br key={index} />;
    if (tag !== "a" && !TextElements.has(tag)) return null;

    const children = Array.from(node.childNodes, render);
    if (tag === "a") {
      const href = node.getAttribute("href")?.trim();
      if (!href || !/^https?:\/\//iu.test(href))
        return <span key={index}>{children}</span>;

      const target =
        node.getAttribute("target") === "_blank" ? "_blank" : undefined;
      return (
        <a key={index} href={href} target={target} rel="noopener noreferrer">
          {children}
        </a>
      );
    }

    const size = node
      .getAttribute("style")
      ?.match(/^\s*font-size\s*:\s*(8pt|9pt)\s*;?\s*$/iu)?.[1];
    const style = tag === "span" && size ? { fontSize: size } : undefined;
    return createElement(tag, { key: index, style }, children);
  };

  return Array.from(template.content.childNodes, render);
}

export const ProductDescription = ({
  description,
}: IProductDescriptionProps) => {
  const content = useMemo(() => renderDescription(description), [description]);
  return <div>{content}</div>;
};
