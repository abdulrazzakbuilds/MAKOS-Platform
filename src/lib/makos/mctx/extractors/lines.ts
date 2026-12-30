// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX extractors — shared line-index helpers.
// Extractors must preserve EXACT source locators: line ranges are computed
// from byte offsets through a prebuilt line index.
// ═══════════════════════════════════════════════════════════════════════════

export class LineIndex {
  private readonly lineStarts: number[] = [];

  constructor(text: string) {
    this.lineStarts.push(0);
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10 /* \n */) this.lineStarts.push(i + 1);
    }
  }

  /** 1-based line number containing the given 0-based offset. */
  lineAt(offset: number): number {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }

  range(startOffset: number, endOffset: number): { start_line: number; end_line: number } {
    return {
      start_line: this.lineAt(startOffset),
      end_line: Math.max(this.lineAt(Math.max(startOffset, endOffset - 1)), this.lineAt(startOffset)),
    };
  }
}

/** Extract front matter (--- ... ---) if present; returns [matter, rest, restOffset]. */
export function splitFrontMatter(
  text: string
): { matter: Record<string, string> | null; rest: string; restStartOffset: number } {
  if (!text.startsWith('---')) return { matter: null, rest: text, restStartOffset: 0 };
  const end = text.indexOf('\n---', 3);
  if (end === -1) return { matter: null, rest: text, restStartOffset: 0 };
  const raw = text.slice(3, end).replace(/^\n/, '');
  const restStart = text.indexOf('\n', end + 4);
  const rest = restStart === -1 ? '' : text.slice(restStart + 1);
  const matter: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_\- ]+):\s*(.*)$/);
    if (m) matter[m[1].trim()] = m[2].trim();
  }
  return { matter, rest, restStartOffset: restStart + 1 };
}
