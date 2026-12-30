// ═══════════════════════════════════════════════════════════════════════════
// MCTX extractor — CSV (P0). Streaming tabular parser: header row, typed
// column list, bounded row ranges with csv_range locators.
// ═══════════════════════════════════════════════════════════════════════════
import type { ExtractionOutput, IRUnit, SourceDescriptor } from '../ir';

export const CSV_EXTRACTOR_ID = 'csv-v1';
const ROWS_PER_UNIT = 25;
const MAX_ROWS = 2000;

export function extractCsv(source: SourceDescriptor, delimiter = ','): ExtractionOutput {
  const warnings: ExtractionOutput['warnings'] = [];
  const text = source.text;
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    return { units: [], warnings: [{ code: 'empty', message: 'CSV has no rows' }], fidelity: 'exact' };
  }
  const header = splitCsvLine(lines[0], delimiter);
  const units: IRUnit[] = [];

  units.push({
    unitKind: 'table',
    title: `${source.displayName} — header`,
    key: 'csv:header',
    locator: { type: 'csv_range', path: source.logicalUri, start_row: 0, end_row: 0, columns: header },
    attributes: { columns: header, column_count: header.length },
    chunks: [
      {
        chunkKind: 'table',
        ordinal: 0,
        locator: { type: 'csv_range', path: source.logicalUri, start_row: 0, end_row: 0, columns: header },
        textContent: `columns: ${header.join(' | ')}`,
      },
    ],
  });

  const dataRows = lines.length - 1;
  if (dataRows > MAX_ROWS) {
    warnings.push({
      code: 'truncated',
      message: `CSV truncated to first ${MAX_ROWS} rows (${dataRows} total)`,
    });
  }
  const rowCount = Math.min(dataRows, MAX_ROWS);
  for (let start = 0; start < rowCount; start += ROWS_PER_UNIT) {
    const end = Math.min(start + ROWS_PER_UNIT, rowCount);
    const rows: string[] = [];
    for (let r = start; r < end; r++) {
      const cells = splitCsvLine(lines[r + 1], delimiter);
      rows.push(cells.map((c, i) => `${header[i] ?? `c${i}`}=${c}`).join(' | '));
    }
    const locator = {
      type: 'csv_range' as const,
      path: source.logicalUri,
      start_row: start + 1,
      end_row: end,
    };
    units.push({
      unitKind: 'record',
      title: `${source.displayName} — rows ${start + 1}-${end}`,
      key: `csv:rows:${start + 1}-${end}`,
      locator,
      attributes: { row_start: start + 1, row_end: end },
      chunks: [
        { chunkKind: 'table_row', ordinal: start, locator, textContent: rows.join('\n') },
      ],
    });
  }
  return { units, warnings, fidelity: 'exact' };
}

/** Minimal CSV cell splitter honoring quoted values with escaped quotes. */
export function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}
