/** The few things that `cleaning-page.ts` needs from an HTML parser. */

import { type DefaultTreeAdapterTypes, parse } from "npm:parse5@8.1.1";

type Node = DefaultTreeAdapterTypes.Node;
export type Element = DefaultTreeAdapterTypes.Element;
export type Tree = DefaultTreeAdapterTypes.Document | Element;

export { parse };

const isElement = (node: Node): node is Element => "tagName" in node;

const childrenOf = (node: Node): Node[] =>
  "childNodes" in node ? node.childNodes : [];

export const attribute = (element: Element, name: string): string | undefined =>
  element.attrs.find((a) => a.name === name)?.value;

export const hasClass = (element: Element, name: string): boolean =>
  (attribute(element, "class") ?? "").split(/\s+/).includes(name);

/** All elements inside, in the order of the page. `test` narrows them down. */
export function find(
  tree: Tree,
  tagName: string,
  test: (element: Element) => boolean = () => true,
): Element[] {
  const found: Element[] = [];
  // Not recursive: a broken page can be nested very deeply.
  const waiting = childrenOf(tree).toReversed();
  for (let node = waiting.pop(); node; node = waiting.pop()) {
    if (isElement(node) && node.tagName === tagName && test(node)) {
      found.push(node);
    }
    waiting.push(...childrenOf(node).toReversed());
  }
  return found;
}

export const parentOf = (element: Element): Element | null =>
  element.parentNode && isElement(element.parentNode)
    ? element.parentNode
    : null;

export const isFirstChild = (element: Element): boolean =>
  childrenOf(element.parentNode as Node).find(isElement) === element;

/** The texts that stand directly in this element, not in another one inside it. */
export const ownTexts = (element: Element): string[] =>
  element.childNodes.flatMap((node) => "value" in node ? [node.value] : []);

/** The whole text of an element. */
export function textOf(element: Element): string {
  let text = "";
  const waiting = childrenOf(element).toReversed();
  for (let node = waiting.pop(); node; node = waiting.pop()) {
    if ("value" in node) text += node.value;
    waiting.push(...childrenOf(node).toReversed());
  }
  return text;
}

/** The text right after an element. Empty when something else comes there. */
export function textAfter(element: Element): string {
  const siblings = childrenOf(element.parentNode as Node);
  const next = siblings[siblings.indexOf(element) + 1];
  return next && "value" in next ? next.value.trim() : "";
}
