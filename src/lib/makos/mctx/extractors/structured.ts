// ═══════════════════════════════════════════════════════════════════════════
// MCTX extractor — structured data (JSON exact; TOML/YAML pragmatic subset
// parsers labeled parser_heuristic). Values under sensitive keys are
// REDACTED to [REDACTED] at extraction time (security gate stage), never
// silently kept. Locators are json_path / toml_path / yaml_path pointers.
// ═══════════════════════════════════════════════════════════════════════════
import type { ExtractionOutput, IRUnit, SourceDescriptor } from '../ir';
import { shouldRedactKey } from '../security';

export const JSON_EXTRACTOR_ID = 'json-v1';
export const TOML_EXTRACTOR_ID = 'toml-v1';
export const YAML_EXTRACTOR_ID = 'yaml-v1';

const MAX_UNITS = 400;

/* ───────────────────────── JSON (exact) ───────────────────────── */

export function extractJson(source: SourceDescriptor): ExtractionOutput {
  const warnings: ExtractionOutput['warnings'] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(source.text);
  } catch (err) {
    return {
      units: [fallbackWholeFile(source, 'json', `invalid JSON: ${(err as Error).message}`)],
      warnings: [{ code: 'parse_error', message: `invalid JSON: ${(err as Error).message}` }],
      fidelity: 'parser_heuristic',
    };
  }
  const units: IRUnit[] = [];
  const walk = (node: unknown, pointer: string, title: string, depth: number) => {
    if (units.length >= MAX_UNITS) {
      warnings.push({ code: 'truncated', message: 'unit budget reached — deep object truncated' });
      return;
    }
    if (Array.isArray(node)) {
      units.push(containerUnit(source, pointer, title, `array(${node.length})`, node));
      for (let i = 0; i < Math.min(node.length, 50); i++) {
        walk(node[i], `${pointer}/${i}`, `${title}[${i}]`, depth + 1);
      }
    } else if (node !== null && typeof node === 'object') {
      const entries = Object.entries(node as Record<string, unknown>);
      units.push(containerUnit(source, pointer, title, `object(${entries.length})`, node));
      for (const [key, value] of entries.slice(0, 60)) {
        if (typeof value === 'object' && value !== null) {
          walk(value, `${pointer}/${escapePointer(key)}`, `${title}.${key}`, depth + 1);
        } else {
          units.push(leafUnit(source, `${pointer}/${escapePointer(key)}`, key, value, `${title}.${key}`));
        }
      }
    } else {
      units.push(leafUnit(source, pointer, title, node, title));
    }
  };
  walk(parsed, '', source.displayName, 0);
  return { units, warnings, fidelity: 'exact' };
}

function containerUnit(
  source: SourceDescriptor,
  pointer: string,
  title: string,
  shape: string,
  node: unknown
): IRUnit {
  const locator = { type: 'json_path' as const, path: source.logicalUri, pointer: pointer || '/' };
  const keys =
    Array.isArray(node) ? node.slice(0, 12).map((_, i) => `[${i}]`) : Object.keys(node as object).slice(0, 12);
  return {
    unitKind: 'key',
    title: `${title} (${shape})`,
    key: `j:${pointer || '/'}`,
    locator,
    attributes: { shape, keys },
    chunks: [
      {
        chunkKind: 'key_value',
        ordinal: 0,
        locator,
        textContent: `${title} :: ${shape} keys=[${keys.join(', ')}]`,
      },
    ],
  };
}

function leafUnit(
  source: SourceDescriptor,
  pointer: string,
  key: string,
  value: unknown,
  title: string
): IRUnit {
  const redacted = shouldRedactKey(key);
  const textValue = redacted ? '[REDACTED]' : JSON.stringify(value);
  const locator = { type: 'json_path' as const, path: source.logicalUri, pointer };
  return {
    unitKind: 'key',
    title,
    key: `j:${pointer}`,
    locator,
    attributes: { redacted },
    chunks: [
      {
        chunkKind: 'key_value',
        ordinal: 0,
        locator,
        textContent: `${key} = ${redacted ? '[REDACTED]' : String(textValue)}`,
      },
    ],
  };
}

function escapePointer(key: string): string {
  return key.replace(/~/g, '~0').replace(/\//g, '~1');
}

/* ───────────────────────── TOML (pragmatic subset) ───────────────────────── */

export function extractToml(source: SourceDescriptor): ExtractionOutput {
  const warnings: ExtractionOutput['warnings'] = [];
  const units: IRUnit[] = [];
  const lines = source.text.split(/\r?\n/);
  let section = 'root';
  let ordinal = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const header = line.match(/^\[+([^\]]+)\]+$/);
    if (header) {
      section = header[1].trim();
      const locator = { type: 'toml_path' as const, path: source.logicalUri, pointer: section };
      units.push({
        unitKind: 'key',
        title: `[${section}]`,
        key: `toml:${section}:${i}`,
        locator,
        chunks: [
          { chunkKind: 'key_value', ordinal: ordinal++, locator, textContent: `section [${section}]` },
        ],
      });
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_.\-"]+)\s*=\s*(.+)$/);
    if (kv) {
      const key = kv[1].replace(/^"|"$/g, '');
      const redacted = shouldRedactKey(key);
      const value = redacted ? '[REDACTED]' : kv[2];
      const pointer = `${section}.${key}`;
      const locator = { type: 'toml_path' as const, path: source.logicalUri, pointer };
      units.push({
        unitKind: 'key',
        title: pointer,
        key: `toml:${pointer}:${i}`,
        locator,
        attributes: { redacted },
        chunks: [{ chunkKind: 'key_value', ordinal: ordinal++, locator, textContent: `${pointer} = ${value}` }],
      });
    }
  }
  warnings.push({ code: 'heuristic_parser', message: 'TOML parsed with a pragmatic subset parser' });
  return { units, warnings, fidelity: 'parser_heuristic' };
}

/* ───────────────────────── YAML (pragmatic subset) ───────────────────────── */

export function extractYaml(source: SourceDescriptor): ExtractionOutput {
  const warnings: ExtractionOutput['warnings'] = [];
  const units: IRUnit[] = [];
  const lines = source.text.split(/\r?\n/);
  let ordinal = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#') || line.trim() === '---') continue;
    const kv = line.match(/^(\s*)([A-Za-z0-9_\-]+):\s*(.*)$/);
    if (kv) {
      const indent = Math.floor(kv[1].length / 2);
      const key = kv[2];
      const valueRaw = kv[3].split(' #')[0].trim();
      const redacted = shouldRedactKey(key);
      const value = redacted ? '[REDACTED]' : valueRaw.replace(/^['"]|['"]$/g, '');
      const pointer = `${'.'.repeat(0)}${key}`.replace(/^\.+/, '');
      const locator = { type: 'yaml_path' as const, path: source.logicalUri, pointer };
      units.push({
        unitKind: 'key',
        title: pointer,
        key: `yaml:${pointer}:${i}`,
        locator,
        attributes: { indent, redacted },
        chunks: [
          {
            chunkKind: 'key_value',
            ordinal: ordinal++,
            locator,
            textContent: `${'  '.repeat(indent)}${key}: ${value}`,
          },
        ],
      });
    }
  }
  warnings.push({
    code: 'heuristic_parser',
    message: 'YAML parsed with a pragmatic line-based subset parser (no anchors/multi-doc)',
  });
  return { units, warnings, fidelity: 'parser_heuristic' };
}

/* ───────────────────────── shared fallback ───────────────────────── */

export function fallbackWholeFile(
  source: SourceDescriptor,
  label: string,
  warning: string
): IRUnit {
  const locator = { type: 'file' as const, path: source.logicalUri };
  return {
    unitKind: 'document',
    title: source.displayName,
    key: `fallback:${label}`,
    locator,
    attributes: { fallback: label },
    chunks: [
      {
        chunkKind: 'body',
        ordinal: 0,
        locator,
        textContent: source.text.slice(0, 8000),
      },
    ],
  };
}
