import { parseDocument } from "htmlparser2";
import {
  findAll,
  getAttributeValue,
  removeElement,
  textContent
} from "domutils";
import type { AnyNode, Element } from "domhandler";

/** Subtrees a browser never renders — the old $("script, style, noscript, iframe, img, svg").remove(). */
const STRIPPED = new Set([
  "script",
  "style",
  "noscript",
  "iframe",
  "img",
  "svg"
]);

function hasClass(el: Element, cls: string): boolean {
  return (getAttributeValue(el, "class") ?? "").split(/\s+/).includes(cls);
}

/** Concatenated text of every descendant with class `cls` — the old $(el).find(sel).text(). */
function classText(root: AnyNode, cls: string): string {
  return findAll((el) => hasClass(el, cls), [root])
    .map(textContent)
    .join("");
}

/**
 * DuckDuckGo HTML results as "Title/Snippet/URL" blocks, max 5, joined by
 * "\n\n---\n\n" — or "No results found." when the page has no result__body.
 */
export function extractSearchResults(html: string): string {
  const doc = parseDocument(html);
  const results = findAll((el) => hasClass(el, "result__body"), [doc])
    .slice(0, 5)
    .map(
      (body) =>
        `Title: ${classText(body, "result__title").trim()}\nSnippet: ${classText(body, "result__snippet").trim()}\nURL: ${classText(body, "result__url").trim()}`
    );
  return results.length > 0 ? results.join("\n\n---\n\n") : "No results found.";
}

/**
 * Visible page text, whitespace collapsed to single spaces, trimmed, first
 * 5000 chars. Reads the whole tree with <head> and invisible subtrees removed:
 * a bare htmlparser2 tree keeps out-of-<body> content where it is, while the
 * old cheerio pipeline's parse5 repair foster-parents it into <body> — so
 * removing only head (not everything outside body) reproduces the old
 * $("body").text() output, stray text included.
 * ponytail: parse5's exact repair points are approximated by document order;
 * no fixture or real page hit a shape where the two differ.
 */
export function extractPageText(html: string): string {
  const doc = parseDocument(html);
  findAll((el) => el.name === "head" || STRIPPED.has(el.name), [doc]).forEach(
    removeElement
  );
  const text = textContent(doc).replace(/\s+/g, " ").trim();
  return text.substring(0, 5000);
}
