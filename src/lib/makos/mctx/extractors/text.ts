// ═══════════════════════════════════════════════════════════════════════════
// MCTX extractor — plain text (P0). Paragraph/section segmentation with
// exact line-range locators.
// ═══════════════════════════════════════════════════════════════════════════
import type { ExtractionOutput, IRUnit, SourceDescriptor } from '../ir';
import { LineIndex } from './lines';

export const TEXT_EXTRACTOR_ID = 'text-v1';

const PARAGRAPH_GAP = /^[\s]*$/;
const MAX_PARAGRAPH = 4000;

export function extractText(source: SourceDescriptor): ExtractionOutput {
  const text = source.text;
  const index = new LineIndex(text);
  const warnings: ExtractionOutput['warnings'] = [];
  const units: IRUnit[] = [];

  // ALL-CAPS-ish or numbered standalone lines act as section titles.
  const lines = text.split('\n');
  const offsets: number[] = [];
  {
    let off = 0;
    for (const l of lines) {
      offsets.push(off);
      off += l.length + 1;
    }
  }

  let paraLines: string[] = [];
  let paraStartOff = 0;
  let ordinal = 0;

  const flush = (endOffset: number) => {
    const body = paraLines.join('\n').trim();
    if (body.length > 0) {
      const loc = {
        type: 'text_range' as const,
        path: source.logicalUri,
        ...index.range(paraStartOff, endOffset),
      };
      let part = 0;
      for (const piece of splitSentences(body, MAX_PARAGRAPH)) {
        units.push({
          unitKind: 'paragraph',
          title: `${source.displayName} · paragraph ${ordinal + 1}${part ? `.${part + 1}` : ''}`,
          key: `p:${paraStartOff}:${part}`,
          locator: loc,
          chunks: [{ chunkKind: 'paragraph', ordinal, locator: loc, textContent: piece }],
        });
        part++;
      }
      ordinal++;
    }
    paraLines = [];
  };

  let currentTitle: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isTitle =
      line.trim().length > 0 &&
      line.trim().length < 80 &&
      (/^[A-Z0-9][A-Z0-9 \-–—:,.']+$/.test(line.trim()) || /^\d+(\.\d+)*\.?\s+\S/.test(line.trim()));
    if (PARAGRAPH_GAP.test(line)) {
      flush(offsets[i]);
      continue;
    }
    if (isTitle && paraLines.length === 0) {
      currentTitle = line.trim();
      const loc = {
        type: 'text_range' as const,
        path: source.logicalUri,
        ...index.range(offsets[i], offsets[i] + line.length),
      };
      units.push({
        unitKind: 'section',
        title: currentTitle,
        key: `s:${offsets[i]}`,
        locator: loc,
        chunks: [{ chunkKind: 'file_outline', ordinal: 0, locator: loc, textContent: `# ${currentTitle}` }],
      });
      continue;
    }
    if (paraLines.length === 0) paraStartOff = offsets[i];
    paraLines.push(line);
  }
  flush(text.length);
  return { units, warnings, fidelity: 'exact' };
}

function splitSentences(body: string, maxLen: number): string[] {
  if (body.length <= maxLen) return [body];
  const sentences = body.match(/[^.!?\n]+[.!?]*\s*/g) ?? [body];
  const out: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (buf.length + s.length > maxLen && buf.length > 0) {
      out.push(buf.trim());
      buf = '';
    }
    buf += s;
  }
  if (buf.trim().length > 0) out.push(buf.trim());
  return out;
}
