/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Mars — Browser Operator (v0.9, UI-TARS / Agent TARS merger).
 *
 * The hybrid browser agent from bytedance/UI-TARS-desktop, stitched into
 * the MAKOS runtime as the DOM-strategy lane:
 *   - OPEN     a page and build a structured PageMap (title, text,
 *              headings, links — the browser's DOM state as an agent map)
 *   - FOLLOW   a link from the current map by text (one hop)
 *   - DISCOVER the web through the search provider (site-scoped or open)
 *   - EXTRACT  readable content from any page
 *
 * Strategy note (faithful to the TARS design): the DOM strategy is
 * preferred first — it is cheaper and deterministic; the GUI/VLM strategy
 * (screenshot + visual grounding) is the escalation lane, wired through
 * the vision gateway where a display exists. Hybrid = DOM first.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { extractPageMap, fetchPage, discoverWeb, type PageMap } from '../../venus/spider';

export type { PageMap };

/** OPEN: fetch a page and return its structured agent map (DOM strategy). */
export async function openUrl(url: string): Promise<PageMap> {
  return fetchPage(url);
}

/**
 * FOLLOW: from a page map, resolve a link by (fuzzy) text and open it.
 * This is the browser-operator's "click" — deterministic, no coordinates.
 */
export async function followLink(pageMap: PageMap, linkText: string): Promise<PageMap> {
  const needle = linkText.toLowerCase().trim();
  const exact = pageMap.links.find((l) => l.text.toLowerCase() === needle);
  const partial =
    exact ??
    pageMap.links.find((l) => l.text.toLowerCase().includes(needle)) ??
    pageMap.links.find((l) => needle.includes(l.text.toLowerCase()));
  if (!partial) {
    throw new Error(
      `No link matching "${linkText}" on ${pageMap.finalUrl}. Available: ${pageMap.links
        .slice(0, 8)
        .map((l) => l.text)
        .join(' | ')}`
    );
  }
  return fetchPage(partial.href);
}

/** DISCOVER: web search, optionally scoped to one site (site: query). */
export async function discoverSite(site: string, query: string, num = 5) {
  const q = site ? `${query} site:${site}` : query;
  return discoverWeb(q, num);
}

/** EXTRACT: clean readable text from raw HTML (headings + links kept). */
export function extractReadable(html: string, url = 'about:extracted'): PageMap {
  return extractPageMap(html, url);
}

/** Compact page brief for model context (the Event Stream's page state). */
export function pageBrief(map: PageMap, maxChars = 2200): string {
  const links = map.links
    .slice(0, 10)
    .map((l, i) => `  [L${i + 1}] ${l.text} → ${l.href}`)
    .join('\n');
  return [
    `PAGE: ${map.title}`,
    `URL: ${map.finalUrl}`,
    `HEADINGS: ${map.headings.slice(0, 8).join(' · ') || '(none)'}`,
    '',
    map.text.slice(0, maxChars),
    '',
    links ? `LINKS:\n${links}` : 'LINKS: (none)',
  ]
    .filter(Boolean)
    .join('\n');
}
