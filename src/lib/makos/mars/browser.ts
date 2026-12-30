// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mars/browser.ts — Browser automation lane (Action Plane).
// the action-plane browser control, adapted to the server sandbox: real page fetch +
// structured extraction via the z-ai page_reader function, with a
// Playwright-style state machine (navigate → describe → extract → follow).
// Every navigation persists a BrowserState snapshot for the action ledger.
// ═══════════════════════════════════════════════════════════════════════════

import ZAI from 'z-ai-web-dev-sdk';
import type { BrowserState } from '../core/types';

const globalForZai = globalThis as unknown as { __makosZai?: ZAI };
async function getZai(): Promise<ZAI> {
  if (!globalForZai.__makosZai) globalForZai.__makosZai = await ZAI.create();
  return globalForZai.__makosZai;
}

export function assertHttpUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http/https URLs are permitted.');
  }
  return parsed;
}

/** Extract headings and links from raw HTML (lightweight parse). */
function extractStructure(html: string): {
  headings: string[];
  links: Array<{ text: string; href: string }>;
  text: string;
} {
  const headings: string[] = [];
  const linkRe = /<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const links: Array<{ text: string; href: string }> = [];
  let m: RegExpExecArray | null;

  const headingRe = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi;
  while ((m = headingRe.exec(html)) && headings.length < 24) {
    const text = stripTags(m[2]).trim();
    if (text) headings.push(text.slice(0, 120));
  }
  while ((m = linkRe.exec(html)) && links.length < 60) {
    const text = stripTags(m[2]).trim();
    const href = m[1];
    if (text && href.startsWith('http')) {
      links.push({ text: text.slice(0, 100), href });
    }
  }
  const text = stripTags(html)
    .replace(/\s{2,}/g, ' ')
    .trim();
  return { headings, links, text };
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

/**
 * Navigate to a URL and capture the structured browser state.
 * Uses the z-ai page_reader for clean extraction (title + html + metadata).
 */
export async function navigate(url: string): Promise<BrowserState> {
  const safeUrl = assertHttpUrl(url);
  const zai = await getZai();
  const result = await zai.functions.invoke('page_reader', { url: safeUrl.toString() });
  const html = result?.data?.html ?? '';
  const title = result?.data?.title ?? safeUrl.hostname;
  const structure = extractStructure(html);

  return {
    url: safeUrl.toString(),
    title,
    excerpt: structure.text.slice(0, 400),
    contentChars: structure.text.length,
    links: structure.links,
    headings: structure.headings,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Read the full page content (for ingestion into Venus or analysis).
 * Returns cleaned text (markdown-ish) suitable for RAG.
 */
export async function readContent(url: string): Promise<{ url: string; title: string; text: string; publishedTime?: string }> {
  const safeUrl = assertHttpUrl(url);
  const zai = await getZai();
  const result = await zai.functions.invoke('page_reader', { url: safeUrl.toString() });
  const html = result?.data?.html ?? '';
  const structure = extractStructure(html);
  // Rebuild readable text with heading structure preserved
  const readable = html
    .replace(/<h1[^>]*>/gi, '\n\n# ')
    .replace(/<h2[^>]*>/gi, '\n\n## ')
    .replace(/<h3[^>]*>/gi, '\n\n### ')
    .replace(/<p[^>]*>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n');
  const text = stripTags(readable).replace(/\n{3,}/g, '\n\n').trim();
  return {
    url: safeUrl.toString(),
    title: result?.data?.title ?? safeUrl.hostname,
    text: text.slice(0, 60000),
    publishedTime: result?.data?.publishedTime,
  };
}

/**
 * "Click" simulation — resolve a link by visible text or href and navigate.
 * (Server-side automation: follows links the agent selects from state.)
 */
export async function clickLink(state: BrowserState, selector: string): Promise<BrowserState> {
  const needle = selector.toLowerCase();
  const target =
    state.links.find((l) => l.text.toLowerCase().includes(needle)) ??
    state.links.find((l) => l.href.toLowerCase().includes(needle));
  if (!target) {
    throw new Error(
      `No matching link for "${selector}". Available: ${state.links.slice(0, 5).map((l) => l.text).join(' · ')}…`
    );
  }
  return navigate(target.href);
}
