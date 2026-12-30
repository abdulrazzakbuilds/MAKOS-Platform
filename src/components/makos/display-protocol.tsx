'use client';

// ── chart protocol renderer ─────────────────────────────────────────
// Renders the frontend visualization protocol: their chat scenes emit
// display blocks (barChart / lineChart / pieChart / table …) that the official
// web UI renders as native echarts — never as raw code. MAKOS previously let
// these leak through the markdown renderer as fenced text. This module parses
// the protocol and mounts the Mercury ChartRenderer / DataTable instead.

import { memo, useCallback, useState } from 'react';
import type { Components } from 'react-markdown';
import { Check, Copy } from 'lucide-react';
import { ChartRenderer, DataTable } from './legacy-shared';
import type { ChartSpecView } from '@/lib/makos-client';

const CHART_KINDS: Record<string, ChartSpecView['chartType']> = {
  barchart: 'bar',
  linechart: 'line',
  areachart: 'area',
  piechart: 'pie',
  scatterchart: 'scatter',
  radarchart: 'radar',
};

type ParsedDisplay =
  | { kind: 'chart'; spec: ChartSpecView }
  | { kind: 'table'; columns: string[]; rows: Record<string, unknown>[] };

/** Split a `"Label": v1, v2 series line into [label, ...values]. */
function parseSeriesLine(line: string): [string, (number | string)[]] | null {
  const m = line.match(/^\s*(?:"([^"]+)"|'([^']+)'|([^:]+?))\s*:\s*(.+?)\s*$/);
  if (!m) return null;
  const label = (m[1] ?? m[2] ?? m[3] ?? '').trim();
  const rawValues = m[4].split(',').map((v) => {
    const t = v.trim().replace(/^["']|["']$/g, '');
    const n = Number(t.replace(/,/g, ''));
    return Number.isFinite(n) && t !== '' ? n : t;
  });
  return [label, rawValues];
}

/**
 * Parse the visualization protocol:
 *   barChart
 *       title Orders by Channel
 *       x-axis channel
 *       y-axis order_count
 *       series
 *           "Store": 157
 */
export function parseDisplayProtocol(raw: string): ParsedDisplay | null {
  const text = raw.replace(/\r\n/g, '\n').trim();
  if (!text) return null;
  const lines = text.split('\n');
  const head = lines[0].trim().toLowerCase();

  // ── table protocol: pipe rows following the type line ──
  if (head === 'table' || head === 'response_table') {
    const rawRows = lines
      .slice(1)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('|') && l.endsWith('|') && !/^\|[\s\-:|]+\|$/.test(l))
      .map((l) =>
        l
          .slice(1, -1)
          .split('|')
          .map((c) => c.trim()),
      );
    if (rawRows.length >= 2) {
      const columns = rawRows[0];
      const rows = rawRows.slice(1).map((cells) => {
        const row: Record<string, unknown> = {};
        columns.forEach((col, i) => {
          const cell = cells[i] ?? '';
          const n = Number(cell.replace(/,/g, ''));
          row[col] = cell !== '' && Number.isFinite(n) ? n : cell;
        });
        return row;
      });
      return { kind: 'table', columns, rows };
    }
    return null;
  }

  const chartType = CHART_KINDS[head];
  if (!chartType) return null;

  let title = '';
  let xKey = '';
  const yKeys: string[] = [];
  const series: [string, (number | string)[]][] = [];
  let inSeries = false;

  for (const line of lines.slice(1)) {
    const t = line.trim();
    if (!t) continue;
    if (/^series$/i.test(t)) {
      inSeries = true;
      continue;
    }
    if (inSeries) {
      const parsed = parseSeriesLine(t);
      if (parsed) series.push(parsed);
      continue;
    }
    const m = t.match(/^(title|x-axis|y-axis|xaxis|yaxis|x_axis|y_axis)\s*[:\s]\s*(.+)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase().replace(/[-_]/g, '');
    const val = m[2].trim();
    if (key === 'title') title = val;
    else if (key === 'xaxis') xKey = val;
    else if (key === 'yaxis') val.split(',').forEach((k) => yKeys.push(k.trim()));
  }

  if (series.length === 0) return null;

  // Synthesize axis keys if the model omitted them (the protocol allows this).
  const arity = Math.max(...series.map(([, v]) => v.length));
  if (!xKey) xKey = 'name';
  const finalYKeys =
    yKeys.length > 0 ? yKeys : Array.from({ length: arity }, (_, i) => (arity === 1 ? 'value' : `value_${i + 1}`));

  const data = series.map(([label, values]) => {
    const row: Record<string, unknown> = { [xKey]: label };
    finalYKeys.forEach((key, i) => {
      row[key] = values[i] ?? 0;
    });
    return row;
  });

  return {
    kind: 'chart',
    spec: { chartType, title: title || '', xKey, yKeys: finalYKeys.slice(0, arity || finalYKeys.length), data },
  };
}

const DisplayBlock = memo(function DisplayBlock({ display }: { display: ParsedDisplay }) {
  if (display.kind === 'table') {
    return (
      <div className="my-3 overflow-hidden rounded-xl border border-plane-mercury/25 bg-plane-mercury/5 p-2">
        <DataTable columns={display.columns} rows={display.rows} maxHeight={280} />
      </div>
    );
  }
  return (
    <div className="my-3 rounded-xl border border-plane-mercury/25 bg-plane-mercury/5 p-3">
      <ChartRenderer spec={display.spec} height={240} />
    </div>
  );
});

function CodeOrDisplay({ className, children }: { className?: string; children?: React.ReactNode }) {
  const raw = String(children ?? '');
  const display = parseDisplayProtocol(raw);
  if (display) return <DisplayBlock display={display} />;
  // Standard fenced/inline code — keep react-markdown's default styling via
  // the .makos-md pre/code CSS, but tag charts so future analysis can find them.
  return (
    <code className={className} data-display={display ? '1' : undefined}>
      {children}
    </code>
  );
}

/** Fenced block wrapper: shows a language chip + one-click copy on hover. */
function PreWithCopy({ children }: { children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async (e: React.MouseEvent<HTMLButtonElement>) => {
    const pre = e.currentTarget.closest('pre');
    const text = pre?.querySelector('code')?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }, []);

  // Extract the language chip from the child code className (language-xxx).
  const child = Array.isArray(children) ? children[0] : children;
  const lang =
    child && typeof child === 'object' && 'props' in (child as React.ReactElement)
      ? String((child as React.ReactElement<{ className?: string }>).props.className ?? '')
          .replace('language-', '') || null
      : null;

  return (
    <div className="group/pre relative">
      <div className="pointer-events-none absolute -top-2 right-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover/pre:opacity-100">
        {lang && (
          <span className="pointer-events-none rounded-md border border-border/60 bg-[var(--mk-sunken)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            {lang}
          </span>
        )}
        <button
          onClick={copy}
          className="flex items-center gap-1 rounded-md border border-border/60 bg-[var(--mk-sunken)] px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground transition-colors hover:border-plane-core/40 hover:text-plane-core"
          aria-label="Copy code"
        >
          {copied ? <Check className="h-2.5 w-2.5 text-plane-venus" /> : <Copy className="h-2.5 w-2.5" />}
          {copied ? 'copied' : 'copy'}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

/**
 * ReactMarkdown components override: intercepts fenced code blocks and mounts
 * native charts for chart protocol blocks; every other fenced block
 * gains a hover language chip + copy button.
 */
export const displayProtocolComponents: Components = {
  code: CodeOrDisplay,
  pre: PreWithCopy,
};
