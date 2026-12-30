// ═══════════════════════════════════════════════════════════════════════════
// MCTX extractor — Markdown (P0). Exact structural extraction: heading
// hierarchy, paragraphs, tables, code fences, front matter. Locators are
// document_section with heading_path + exact line ranges.
// ═══════════════════════════════════════════════════════════════════════════
import type { ExtractionOutput, ExtractionOptions, IRUnit, SourceDescriptor } from '../ir';
import type { Locator } from '../locator';
import { LineIndex, splitFrontMatter } from './lines';

export const MARKDOWN_EXTRACTOR_ID = 'markdown-v1';

interface SectionCursor {
  startOffset: number;
  headingPath: string[];
  level: number;
  title: string;
}

export function extractMarkdown(
  source: SourceDescriptor,
  options: ExtractionOptions = {}
): ExtractionOutput {
  const text = source.text;
  const index = new LineIndex(text);
  const maxChunk = options.maxChunkChars ?? 4000;
  const warnings: ExtractionOutput['warnings'] = [];
  const units: IRUnit[] = [];

  const { matter, rest, restStartOffset } = splitFrontMatter(text);
  if (matter) {
    units.push({
      unitKind: 'key',
      title: 'front matter',
      key: 'frontmatter',
      locator: { type: 'text_range', path: source.logicalUri, start_line: 1, end_line: index.lineAt(restStartOffset - 1) },
      attributes: { front_matter: matter },
      chunks: [
        {
          chunkKind: 'key_value',
          ordinal: 0,
          locator: { type: 'text_range', path: source.logicalUri, start_line: 1, end_line: index.lineAt(restStartOffset - 1) },
          textContent: Object.entries(matter)
            .map(([k, v]) => `${k}: ${v}`)
            .join('\n'),
        },
      ],
    });
  }

  // Walk lines, splitting on headings / fences / paragraphs / tables.
  const lines = rest.split('\n');
  const base = restStartOffset;
  const lineOffsets: number[] = [];
  {
    let off = base;
    for (const l of lines) {
      lineOffsets.push(off);
      off += l.length + 1;
    }
  }

  let cursor: SectionCursor | null = null;
  let paraStart = -1;
  let tableStart = -1;
  let fenceStart = -1;
  let fenceLang = '';
  let sectionOrdinal = 0;

  const closeParagraph = (endLineIdx: number) => {
    if (paraStart === -1) return;
    const startOff = lineOffsets[paraStart];
    const endOff = endLineIdx >= lineOffsets.length ? text.length : lineOffsets[endLineIdx];
    const body = text.slice(startOff, endOff).trim();
    if (body.length > 0) {
      const path = cursor ? cursor.headingPath : ['(root)'];
      const loc: Locator = {
        type: 'document_section',
        path: source.logicalUri,
        heading_path: path,
        ...index.range(startOff, endOff),
      };
      // Long paragraphs split at safe sentence boundaries.
      let part = 0;
      for (const piece of splitParagraph(body, maxChunk)) {
        units.push({
          unitKind: 'paragraph',
          title: `${path[path.length - 1]} · paragraph ${part + 1}`,
          key: `p:${startOff}:${part}`,
          parentUnitKey: cursor ? cursor.title : undefined,
          locator: loc,
          chunks: [
            { chunkKind: 'paragraph', ordinal: part, locator: loc, textContent: piece },
          ],
          attributes: { heading_path: path },
        });
        part++;
      }
    }
    paraStart = -1;
  };

  const closeTable = (endLineIdx: number) => {
    if (tableStart === -1) return;
    const startOff = lineOffsets[tableStart];
    const endOff = endLineIdx >= lineOffsets.length ? text.length : lineOffsets[endLineIdx];
    const body = text.slice(startOff, endOff).trim();
    if (body.length > 0) {
      const path = cursor ? cursor.headingPath : ['(root)'];
      const loc: Locator = {
        type: 'document_section',
        path: source.logicalUri,
        heading_path: [...path, '(table)'],
        ...index.range(startOff, endOff),
      };
      units.push({
        unitKind: 'table',
        title: `${path[path.length - 1]} · table`,
        key: `t:${startOff}`,
        locator: loc,
        chunks: [{ chunkKind: 'table', ordinal: 0, locator: loc, textContent: body }],
        attributes: { heading_path: path },
      });
    }
    tableStart = -1;
  };

  const closeFence = (endLineIdx: number) => {
    if (fenceStart === -1) return;
    const startOff = lineOffsets[fenceStart];
    const endOff = endLineIdx >= lineOffsets.length ? text.length : lineOffsets[endLineIdx];
    const body = text.slice(startOff, endOff).trim();
    if (body.length > 0) {
      const path = cursor ? cursor.headingPath : ['(root)'];
      const loc: Locator = {
        type: 'document_section',
        path: source.logicalUri,
        heading_path: [...path, `(code: ${fenceLang || 'plain'})`],
        ...index.range(startOff, endOff),
      };
      units.push({
        unitKind: 'section',
        title: `${path[path.length - 1]} · code fence (${fenceLang || 'plain'})`,
        key: `f:${startOff}`,
        locator: loc,
        language: fenceLang || undefined,
        chunks: [{ chunkKind: 'body', ordinal: 0, locator: loc, textContent: body }],
        attributes: { heading_path: path, code_fence: true },
      });
    }
    fenceStart = -1;
    fenceLang = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trimEnd();

    if (fenceStart !== -1) {
      if (/^\s*```/.test(line)) closeFence(i);
      continue;
    }
    if (/^\s*```/.test(line)) {
      closeParagraph(i);
      closeTable(i);
      fenceStart = i + 1;
      fenceLang = line.replace(/^\s*```/, '').trim();
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeParagraph(i);
      closeTable(i);
      const level = heading[1].length;
      const title = heading[2].trim();
      if (cursor) {
        units.push(sectionUnit(source, cursor, index, sectionOrdinal));
        sectionOrdinal++;
      }
      const parentPath = cursor ? cursor.headingPath.slice(0, Math.max(0, level - 1)) : [];
      cursor = {
        startOffset: lineOffsets[i],
        headingPath: [...parentPath.slice(0, level - 1), title],
        level,
        title,
      };
      continue;
    }

    const isTableRow = /^\s*\|.*\|\s*$/.test(line);
    if (isTableRow) {
      if (tableStart === -1) {
        closeParagraph(i);
        tableStart = i;
      }
      continue;
    }
    if (tableStart !== -1) closeTable(i);

    if (line.trim().length === 0) {
      closeParagraph(i);
    } else if (paraStart === -1) {
      paraStart = i;
    }
  }
  const endIdx = lines.length;
  closeParagraph(endIdx);
  closeTable(endIdx);
  closeFence(endIdx);
  if (cursor) units.push(sectionUnit(source, cursor, index, sectionOrdinal));

  return { units, warnings, fidelity: 'exact' };
}

function sectionUnit(source: SourceDescriptor, cursor: SectionCursor, index: LineIndex, ordinal: number): IRUnit {
  const loc: Locator = {
    type: 'document_section',
    path: source.logicalUri,
    heading_path: cursor.headingPath,
    start_line: index.lineAt(cursor.startOffset),
    end_line: index.lineAt(Math.max(cursor.startOffset, source.text.length - 1)),
  };
  return {
    unitKind: 'section',
    title: cursor.title,
    qualifiedName: cursor.headingPath.join(' > '),
    key: `s:${cursor.startOffset}`,
    locator: loc,
    attributes: { heading_path: cursor.headingPath, heading_level: cursor.level },
    chunks: [
      {
        chunkKind: 'file_outline',
        ordinal,
        locator: loc,
        textContent: `# ${cursor.headingPath.join(' > ')}`,
      },
    ],
  };
}

/** Split long paragraph text at sentence boundaries (safe structural split). */
function splitParagraph(body: string, maxChunk: number): string[] {
  if (body.length <= maxChunk) return [body];
  const sentences = body.match(/[^.!?\n]+[.!?]*\s*/g) ?? [body];
  const out: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (buf.length + s.length > maxChunk && buf.length > 0) {
      out.push(buf.trim());
      buf = '';
    }
    buf += s;
  }
  if (buf.trim().length > 0) out.push(buf.trim());
  return out;
}
