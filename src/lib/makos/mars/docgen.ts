// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mars/docgen.ts — Document & website generation (Action Plane).
// the action-plane flagship abilities: generate polished documents (reports, briefs,
// SOPs) and complete websites (React/Tailwind-styled single-page apps) from
// natural-language briefs, writing them into the Mars file workspace and
// minting downloadable artifacts.
// ═══════════════════════════════════════════════════════════════════════════

import { llmProxy } from '../core/llm-proxy';
import { fileOperation } from './filesystem';

export interface GeneratedDocument {
  kind: 'report' | 'document' | 'website' | 'spreadsheet';
  title: string;
  filename: string;
  format: 'md' | 'html';
  content: string;
  path: string;
  sizeBytes: number;
}

/** SLUG-ify a title into a filesystem-safe filename. */
function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'untitled'
  );
}

const DOC_PROMPT = `You are MAKOS's document generation engine. Produce a complete, professional {kind} in {format} format about:

{brief}

Requirements:
- Dense, structured content with headings, tables and lists where useful
- Include an executive summary at the top and a next-steps section at the end
- Output ONLY the document body — no meta commentary, no code fences around the whole output`;

const SITE_PROMPT = `You are MAKOS's website generation engine (the action-plane website-builder DNA). Generate a COMPLETE single-file website as valid HTML with embedded CSS.

Brief:
{brief}

Hard requirements:
- Modern, responsive layout (mobile-first), warm dark theme (deep charcoal background, amber/orange/red accents — NEVER blue/indigo)
- System font stack or Google Fonts via CDN link
- Real sections based on the brief (hero, features, content, footer)
- Smooth CSS animations (fade-in on load, hover transitions)
- Semantic HTML5 + accessibility (aria labels, alt text)
- Output ONLY the raw HTML starting with <!DOCTYPE html> — no markdown fences, no commentary`;

export async function generateDocument(args: {
  brief: string;
  kind: 'report' | 'document' | 'website';
  format?: 'md' | 'html';
  title?: string;
  threadId?: string;
  workspaceSubdir?: string;
}): Promise<GeneratedDocument> {
  const isSite = args.kind === 'website';
  const format: 'md' | 'html' = isSite ? 'html' : args.format ?? 'md';
  const prompt = (isSite ? SITE_PROMPT : DOC_PROMPT)
    .replace('{kind}', args.kind)
    .replace('{format}', format === 'md' ? 'markdown' : 'HTML')
    .replace('{brief}', args.brief);

  const response = await llmProxy.complete({
    plane: 'mars',
    threadId: args.threadId,
    temperature: 0.6,
    maxTokens: 6000,
    messages: [
      { role: 'system', content: 'You are a senior technical writer and web designer. Produce polished, production-ready output.' },
      { role: 'user', content: prompt },
    ],
  });

  let content = response.content.trim();
  // Strip accidental code fences around the whole document
  const fence = content.match(/^```[a-z]*\s*\n([\s\S]*?)\n```$/);
  if (fence) content = fence[1].trim();
  if (isSite) {
    const doctypeIdx = content.search(/<!DOCTYPE html>/i);
    if (doctypeIdx > 0) content = content.slice(doctypeIdx);
  }

  const title =
    args.title ??
    (content.match(/^#\s+(.+)$/m)?.[1] ??
      content.match(/<title>(.+?)<\/title>/i)?.[1] ??
      args.brief.slice(0, 48));
  const timestamp = new Date().toISOString().slice(0, 10);
  const filename = `${slugify(title)}-${timestamp}.${format}`;
  const subdir = args.workspaceSubdir ?? (isSite ? 'sites' : 'documents');
  const path = `${subdir}/${filename}`;

  const write = await fileOperation('write', path, content);
  if (!write.ok) throw new Error(`Failed to persist generated file: ${write.error}`);

  return {
    kind: args.kind,
    title,
    filename,
    format,
    content,
    path,
    sizeBytes: Buffer.byteLength(content),
  };
}

/**
 * Spreadsheet generation (the action-plane "Excel" ability): converts structured rows
 * into CSV written to the Mars workspace.
 */
export async function generateSpreadsheet(args: {
  title: string;
  columns: string[];
  rows: Array<Array<string | number | null>>;
}): Promise<GeneratedDocument> {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const content = [
    args.columns.map(esc).join(','),
    ...args.rows.map((r) => r.map(esc).join(',')),
  ].join('\n');
  const filename = `${slugify(args.title)}.csv`;
  const path = `spreadsheets/${filename}`;
  const write = await fileOperation('write', path, content);
  if (!write.ok) throw new Error(`Failed to persist spreadsheet: ${write.error}`);
  return {
    kind: 'spreadsheet',
    title: args.title,
    filename,
    format: 'md',
    content,
    path,
    sizeBytes: Buffer.byteLength(content),
  };
}
