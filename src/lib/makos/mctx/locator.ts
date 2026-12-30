// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — structured, kind-specific source locators (port of locator.py).
// Every locator is validated on creation; chunk array indexes are never used
// as identity. Kinds: file, text_range, document_section, code_symbol,
// json_path, yaml_path, toml_path, csv_range.
// ═══════════════════════════════════════════════════════════════════════════
import { MctxError } from './constants';

export type Locator =
  | { type: 'file'; path: string }
  | { type: 'text_range'; path: string; start_line: number; end_line: number }
  | {
      type: 'document_section';
      path: string;
      heading_path: string[];
      start_line: number;
      end_line: number;
    }
  | {
      type: 'code_symbol';
      path: string;
      symbol: string;
      start_line: number;
      end_line: number;
    }
  | { type: 'json_path'; path: string; pointer: string }
  | { type: 'yaml_path'; path: string; pointer: string }
  | { type: 'toml_path'; path: string; pointer: string }
  | {
      type: 'csv_range';
      path: string;
      start_row: number;
      end_row: number;
      columns?: string[];
    };

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** Validate a locator on creation — throws MCTX_INVALID_ARTIFACT on bad shape. */
export function validateLocator(loc: Locator): Locator {
  const fail = (why: string) => {
    throw new MctxError('MCTX_INVALID_ARTIFACT', `invalid locator: ${why}`, { locator: loc });
  };
  if (!loc || typeof loc.type !== 'string') fail('missing type');
  switch (loc.type) {
    case 'file':
      if (!loc.path) fail('file locator requires path');
      break;
    case 'text_range':
      if (!loc.path) fail('text_range requires path');
      if (!isPositiveInt(loc.start_line) || !isPositiveInt(loc.end_line)) fail('line numbers must be integers');
      if (loc.end_line < loc.start_line) fail('end_line before start_line');
      break;
    case 'document_section': {
      if (!loc.path) fail('document_section requires path');
      if (!Array.isArray(loc.heading_path) || loc.heading_path.length === 0) {
        fail('document_section requires non-empty heading_path');
      }
      if (!isPositiveInt(loc.start_line) || !isPositiveInt(loc.end_line)) fail('line numbers must be integers');
      if (loc.end_line < loc.start_line) fail('end_line before start_line');
      break;
    }
    case 'code_symbol':
      if (!loc.path) fail('code_symbol requires path');
      if (!loc.symbol) fail('code_symbol requires symbol');
      if (!isPositiveInt(loc.start_line) || !isPositiveInt(loc.end_line)) fail('line numbers must be integers');
      if (loc.end_line < loc.start_line) fail('end_line before start_line');
      break;
    case 'json_path':
    case 'yaml_path':
    case 'toml_path':
      if (!loc.path) fail(`${loc.type} requires path`);
      if (typeof loc.pointer !== 'string' || !loc.pointer) fail(`${loc.type} requires pointer`);
      break;
    case 'csv_range':
      if (!loc.path) fail('csv_range requires path');
      if (!isPositiveInt(loc.start_row) || !isPositiveInt(loc.end_row)) fail('rows must be integers');
      if (loc.end_row < loc.start_row) fail('end_row before start_row');
      break;
    default:
      fail(`unknown locator type ${(loc as { type: string }).type}`);
  }
  return loc;
}

/** Human-readable rendering of a locator for envelopes and UIs. */
export function formatLocator(loc: Locator): string {
  switch (loc.type) {
    case 'file':
      return loc.path;
    case 'text_range':
      return `${loc.path}:${loc.start_line}-${loc.end_line}`;
    case 'document_section':
      return `${loc.path}#${loc.heading_path.join(' > ')}:${loc.start_line}-${loc.end_line}`;
    case 'code_symbol':
      return `${loc.path}::${loc.symbol}:${loc.start_line}-${loc.end_line}`;
    case 'json_path':
    case 'yaml_path':
    case 'toml_path':
      return `${loc.path}#${loc.pointer}`;
    case 'csv_range':
      return `${loc.path}:rows ${loc.start_row}-${loc.end_row}`;
    default:
      return JSON.stringify(loc);
  }
}
