// ═══════════════════════════════════════════════════════════════════════════
// MCTX extractor — code (TS/JS/TSX/JSX/Python). Structural heuristic scanner.
//
// Honesty contract (matching the reference engine): this is labeled
// `parser_heuristic` with confidence < 1.0 — NOT a full AST. A tree-sitter
// upgrade path is documented; the heuristic is deterministic and preserves
// exact line ranges, signatures, imports, and symbol boundaries. A lossy
// summary is never used in place of the exact body.
// ═══════════════════════════════════════════════════════════════════════════
import type { ExtractionOutput, IREdge, IRUnit, SourceDescriptor } from '../ir';
import { LineIndex } from './lines';

export const CODE_EXTRACTOR_ID = 'code-heuristic-v1';
export const CODE_EXTRACTOR_CONFIDENCE = 0.85;

interface SymbolMatch {
  kind: 'function' | 'class' | 'interface' | 'type' | 'enum' | 'method';
  name: string;
  signature: string;
  startLine: number; // 1-based
  bodyEndLine: number;
}

export function extractCode(source: SourceDescriptor): ExtractionOutput {
  const text = source.text;
  const index = new LineIndex(text);
  const language = source.extension === 'py' ? 'python' : 'typescript';
  const warnings: ExtractionOutput['warnings'] = [];
  const lines = text.split('\n');
  const offsets: number[] = [];
  {
    let off = 0;
    for (const l of lines) {
      offsets.push(off);
      off += l.length + 1;
    }
  }

  const imports: string[] = [];
  const symbols: SymbolMatch[] = [];
  const edges: IREdge[] = [];

  const fileName = source.displayName.split('/').pop() ?? source.displayName;

  if (language === 'python') {
    scanPython(lines, imports, symbols);
  } else {
    scanTsJs(lines, imports, symbols);
  }

  const isTestFile = /(^|[/\\._-])(test|tests|spec|__tests__)([/\\._-]|$)/i.test(fileName);
  const units: IRUnit[] = [];

  // File outline unit — the L0 "map" of this file.
  units.push({
    unitKind: 'file',
    title: fileName,
    qualifiedName: fileName,
    key: 'file',
    locator: { type: 'file', path: source.logicalUri },
    attributes: { language, import_count: imports.length, symbol_count: symbols.length },
    chunks: [
      {
        chunkKind: 'file_outline',
        ordinal: 0,
        locator: { type: 'file', path: source.logicalUri },
        textContent:
          `${fileName} (${language})\n` +
          (imports.length ? `imports: ${imports.join(', ')}\n` : '') +
          (symbols.length ? `symbols: ${symbols.map((s) => `${s.kind} ${s.name}`).join(', ')}` : ''),
      },
    ],
  });

  for (const imp of imports) {
    edges.push({
      fromNode: fileName,
      toNode: imp,
      edgeType: 'imports',
      provenance: 'parser_heuristic',
      confidence: CODE_EXTRACTOR_CONFIDENCE,
    });
  }

  for (const sym of symbols) {
    const locator = {
      type: 'code_symbol' as const,
      path: source.logicalUri,
      symbol: sym.name,
      start_line: sym.startLine,
      end_line: sym.bodyEndLine,
    };
    const bodyStart = offsets[sym.startLine - 1];
    const bodyEnd = sym.bodyEndLine < lines.length ? offsets[sym.bodyEndLine] : text.length;
    const bodyText = text.slice(bodyStart, bodyEnd).replace(/\s+$/, '');
    if (bodyText.trim().length === 0) continue;
    if (bodyText.length > 16000) {
      warnings.push({
        code: 'oversized_symbol',
        message: `symbol ${sym.name} body exceeds 16000 chars — truncated for indexing (original retrievable by expansion)`,
      });
    }
    const titleChunk = `${sym.kind} ${sym.name}`;
    units.push({
      unitKind: sym.kind,
      title: sym.name,
      qualifiedName: `${fileName.replace(/\.[^.]+$/, '')}.${sym.name}`,
      key: `sym:${sym.name}:${sym.startLine}`,
      locator,
      language,
      attributes: { confidence: CODE_EXTRACTOR_CONFIDENCE, heuristic: true },
      symbols: [
        {
          name: sym.name,
          qualifiedName: `${fileName.replace(/\.[^.]+$/, '')}.${sym.name}`,
          symbolKind: sym.kind,
          language,
          signature: sym.signature,
          confidence: CODE_EXTRACTOR_CONFIDENCE,
        },
      ],
      chunks: [
        {
          chunkKind: 'signature',
          ordinal: 0,
          locator,
          textContent: sym.signature,
        },
        {
          chunkKind: 'body',
          ordinal: 1,
          locator,
          textContent: bodyText.slice(0, 16000),
        },
      ],
    });
    if (isTestFile && sym.kind === 'function') {
      edges.push({
        fromNode: sym.name,
        toNode: fileName,
        edgeType: 'tested_by',
        provenance: 'parser_heuristic',
        confidence: CODE_EXTRACTOR_CONFIDENCE,
      });
    }
  }

  warnings.push({
    code: 'heuristic_parser',
    message: `${language} parsed with a structural heuristic scanner (tree-sitter upgrade path documented)`,
  });
  void index;
  return { units, warnings, fidelity: 'parser_heuristic', edges };
}

/* ─────────────── TS / JS structural scan ─────────────── */

function scanTsJs(lines: string[], imports: string[], symbols: SymbolMatch[]): void {
  // Imports: import X from 'm'; import {a,b} from 'm'; require('m')
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('//') || t.startsWith('*')) continue;
    let m = t.match(/^import\s+[^'"]*from\s+['"]([^'"]+)['"]/);
    if (!m) m = t.match(/^import\s+['"]([^'"]+)['"]/);
    if (!m) {
      const req = t.match(/=\s*require\(\s*['"]([^'"]+)['"]\s*\)/);
      if (req) m = req;
    }
    if (m && m[1]) imports.push(m[1]);
    if (/^\s*import\s|^\s*export\s/.test(line)) {
      // also catch side-effect imports handled above
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) continue;

    let kind: SymbolMatch['kind'] | null = null;
    let name = '';
    let sigEnd = i;

    let m =
      t.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_$]+)/) ||
      null;
    if (m) {
      kind = 'function';
      name = m[1];
    }
    if (!m) {
      m = t.match(/^(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z0-9_$]+)/);
      if (m) {
        kind = 'class';
        name = m[1];
      }
    }
    if (!m) {
      m = t.match(/^(?:export\s+)?interface\s+([A-Za-z0-9_$]+)/);
      if (m) {
        kind = 'interface';
        name = m[1];
      }
    }
    if (!m) {
      m = t.match(/^(?:export\s+)?type\s+([A-Za-z0-9_$]+)\s*[=<]/);
      if (m) {
        kind = 'type';
        name = m[1];
      }
    }
    if (!m) {
      m = t.match(/^(?:export\s+)?enum\s+([A-Za-z0-9_$]+)/);
      if (m) {
        kind = 'enum';
        name = m[1];
      }
    }
    if (!m) {
      // const name = (...) => {  |  const name = async (...) =>
      m = t.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*(?::[^=]*)?=\s*(?:async\s*)?\([^)]*\)\s*(?::[^=]*)?=>/);
      if (m) {
        kind = 'function';
        name = m[1];
      }
    }
    if (!kind || !m) continue;

    // Signature: accumulate lines until the opening brace (max 6 lines).
    let sig = t;
    for (let j = i; j < Math.min(i + 6, lines.length); j++) {
      sig = lines.slice(i, j + 1).map((l) => l.trim()).join(' ');
      sigEnd = j;
      if (/\{/.test(lines[j])) break;
      if (kind === 'type' && /;|\}/.test(lines[j])) {
        sigEnd = j;
        break;
      }
    }
    sig = sig.replace(/\s+/g, ' ').slice(0, 400);

    // Body end: brace matching from the signature line.
    let depth = 0;
    let sawOpen = false;
    let endLine = sigEnd;
    for (let j = i; j < lines.length; j++) {
      for (const ch of lines[j]) {
        if (ch === '{') {
          depth++;
          sawOpen = true;
        } else if (ch === '}') depth--;
      }
      endLine = j;
      if (sawOpen && depth <= 0) break;
      if (!sawOpen && (kind === 'type' || j > sigEnd + 1)) break;
    }
    if (!sawOpen) endLine = sigEnd;
    symbols.push({ kind, name, signature: sig, startLine: i + 1, bodyEndLine: endLine + 1 });
  }
}

/* ─────────────── Python structural scan ─────────────── */

function scanPython(lines: string[], imports: string[], symbols: SymbolMatch[]): void {
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i];
    const trimmed = t.trim();
    if (trimmed.startsWith('#')) continue;

    let m = trimmed.match(/^from\s+([.\w]+)\s+import\s/);
    if (m) imports.push(m[1]);
    else if (/^import\s+[.\w]/.test(trimmed)) {
      m = trimmed.match(/^import\s+([.\w]+)/);
      if (m) imports.push(m[1]);
    }

    let kind: SymbolMatch['kind'] | null = null;
    let name = '';
    m = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z0-9_]+)/);
    if (m) {
      kind = 'function';
      name = m[1];
    }
    if (!m) {
      m = trimmed.match(/^class\s+([A-Za-z0-9_]+)/);
      if (m) {
        kind = 'class';
        name = m[1];
      }
    }
    if (!kind || !m) continue;

    // Signature: def/class line(s) up to the closing colon (max 4 lines).
    let sig = trimmed;
    let sigEnd = i;
    if (!trimmed.endsWith(':')) {
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        sig += ' ' + lines[j].trim();
        sigEnd = j;
        if (lines[j].trimEnd().endsWith(':')) break;
      }
    }
    sig = sig.replace(/\s+/g, ' ').slice(0, 400);

    // Body end: indent-based block (next non-blank line with indent <= def indent).
    const indent = t.match(/^(\s*)/)?.[1].length ?? 0;
    let endLine = sigEnd;
    for (let j = sigEnd + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.trim().length === 0) {
        endLine = j;
        continue;
      }
      const lineIndent = line.match(/^(\s*)/)?.[1].length ?? 0;
      if (lineIndent <= indent) break;
      endLine = j;
    }
    symbols.push({ kind, name, signature: sig, startLine: i + 1, bodyEndLine: endLine + 1 });
  }
}
