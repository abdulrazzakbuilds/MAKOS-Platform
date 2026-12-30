// ═══════════════════════════════════════════════════════════════════════════
// MCTX extractor registry. Selection uses content sniffing, not extension
// alone: a file named .txt containing JSON must not force an unsafe parser.
// Every extractor declares its id/version/fidelity for reproducible runs.
// ═══════════════════════════════════════════════════════════════════════════
import type { ExtractionOptions, ExtractionOutput, SourceDescriptor } from '../ir';
import { extractMarkdown, MARKDOWN_EXTRACTOR_ID } from './markdown';
import { extractJson, extractToml, extractYaml, JSON_EXTRACTOR_ID, TOML_EXTRACTOR_ID, YAML_EXTRACTOR_ID } from './structured';
import { extractCsv, CSV_EXTRACTOR_ID } from './csv';
import { extractText, TEXT_EXTRACTOR_ID } from './text';
import { extractCode, CODE_EXTRACTOR_ID } from './code';

export interface ExtractorSpec {
  id: string;
  version: string;
  /** Extensions this extractor claims (lowercase, no dot). */
  extensions: readonly string[];
  /** Content sniff: return a confidence this extractor handles the text. */
  sniff?: (source: SourceDescriptor) => number;
  extract: (source: SourceDescriptor, options?: ExtractionOptions) => ExtractionOutput;
}

export const EXTRACTORS: ExtractorSpec[] = [
  {
    id: JSON_EXTRACTOR_ID,
    version: '1.0.0',
    extensions: ['json'],
    sniff: (s) => {
      const t = s.text.trimStart();
      return (t.startsWith('{') || t.startsWith('[')) && safeJsonCheck(s.text) ? 1.0 : 0;
    },
    extract: extractJson,
  },
  {
    id: MARKDOWN_EXTRACTOR_ID,
    version: '1.0.0',
    extensions: ['md', 'markdown'],
    sniff: (s) => {
      const lines = s.text.split('\n').filter((l) => l.trim());
      const headingCount = lines.filter((l) => /^#{1,6}\s/.test(l)).length;
      return headingCount >= 1 ? 0.9 : 0.2;
    },
    extract: extractMarkdown,
  },
  {
    id: YAML_EXTRACTOR_ID,
    version: '1.0.0',
    extensions: ['yaml', 'yml'],
    sniff: (s) => {
      const lines = s.text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
      const kv = lines.filter((l) => /^[A-Za-z0-9_\- ]+:\s/.test(l) || /^[A-Za-z0-9_\- ]+:\s*$/.test(l)).length;
      return lines.length > 0 && kv / lines.length > 0.4 ? 0.8 : 0.1;
    },
    extract: extractYaml,
  },
  {
    id: TOML_EXTRACTOR_ID,
    version: '1.0.0',
    extensions: ['toml'],
    sniff: (s) => {
      const lines = s.text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
      const tomlish = lines.filter((l) => /^\[+([^\]]+)\]+$/u.test(l.trim()) || /^[A-Za-z0-9_.\-"]+\s*=\s*\S/.test(l)).length;
      return lines.length > 0 && tomlish / lines.length > 0.5 ? 0.8 : 0.1;
    },
    extract: extractToml,
  },
  {
    id: CSV_EXTRACTOR_ID,
    version: '1.0.0',
    extensions: ['csv'],
    sniff: (s) => {
      const first = s.text.split(/\r?\n/)[0] ?? '';
      if (!first.includes(',')) return 0;
      const commas = (first.match(/,/g) ?? []).length;
      const second = (s.text.split(/\r?\n/)[1] ?? '').replace(/"[^"]*"/g, '');
      const commas2 = (second.match(/,/g) ?? []).length;
      return commas >= 1 && commas2 === commas ? 0.9 : 0.3;
    },
    extract: (s, o) => extractCsv(s, ','),
  },
  {
    id: CODE_EXTRACTOR_ID,
    version: '1.0.0',
    extensions: ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py'],
    extract: extractCode,
  },
  {
    id: TEXT_EXTRACTOR_ID,
    version: '1.0.0',
    extensions: ['txt', 'log', 'text', ''],
    extract: extractText,
  },
];

function safeJsonCheck(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export interface ExtractorChoice {
  extractor: ExtractorSpec;
  reason: 'extension+sniff' | 'sniff' | 'extension' | 'fallback';
}

/** Content sniffing FIRST, extension as tiebreaker (architecture §7.1). */
export function chooseExtractor(source: SourceDescriptor): ExtractorChoice {
  const ext = (source.extension ?? source.displayName.split('.').pop() ?? '').toLowerCase();
  let best: { spec: ExtractorSpec; score: number; sniffed: boolean } | null = null;
  for (const spec of EXTRACTORS) {
    const sniff = spec.sniff ? spec.sniff(source) : 0;
    const extBonus = spec.extensions.includes(ext) ? 0.15 : 0;
    const score = sniff + extBonus;
    if (!best || score > best.score) {
      best = { spec, score, sniffed: sniff > 0 };
    }
  }
  if (best && best.score >= 0.8) return { extractor: best.spec, reason: 'extension+sniff' };
  if (best && best.sniffed && best.score >= 0.5) return { extractor: best.spec, reason: 'sniff' };
  const byExt = EXTRACTORS.find((spec) => spec.extensions.includes(ext));
  if (byExt) return { extractor: byExt, reason: 'extension' };
  const textLike = EXTRACTORS.find((spec) => spec.id === TEXT_EXTRACTOR_ID)!;
  return { extractor: textLike, reason: 'fallback' };
}

export function extractorInfo(spec: ExtractorSpec): { extractorId: string; extractorVersion: string; fidelity: string } {
  return { extractorId: spec.id, extractorVersion: spec.version, fidelity: '' };
}
