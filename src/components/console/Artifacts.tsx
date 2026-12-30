'use client';

/**
 * Console artifact renderer — the visible output of real work.
 * Tables, metrics, code, reports and a compact SVG bar/line chart.
 * Everything inherits console tokens so light and dark both read.
 */
import * as React from 'react';
import { Code2, LayoutGrid, LineChart, ScrollText, Table2 } from 'lucide-react';
import type { Artifact } from '@/types/makos';
import { cn } from '@/lib/utils';

/* ─────────────────────────────── table ──────────────────────────────────── */

function TableArtifact({ a }: { a: Extract<Artifact, { type: 'table' }> }) {
  const MAX = 12;
  const rows = a.rows.slice(0, MAX);
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <table className="datatable">
        <thead>
          <tr>
            {a.columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {a.columns.map((c) => {
                const v = (r as Record<string, unknown>)[c];
                const num = typeof v === 'number';
                return (
                  <td key={c} className={num ? 'text-right tabular-nums' : ''}>
                    {num ? v.toLocaleString() : String(v ?? '—')}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {(a.rowCount ?? a.rows.length) > MAX && (
        <div className="border-t border-border bg-sunken px-3 py-1.5 text-[11.5px] text-muted-foreground">
          {a.rows.length - MAX > 0 ? `+${(a.rowCount ?? a.rows.length) - MAX} more rows` : ''}
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────── metrics ─────────────────────────────────── */

function MetricsArtifact({ a }: { a: Extract<Artifact, { type: 'metrics' }> }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {a.items.map((m, i) => (
        <div key={i} className="rounded-md border border-border bg-sunken px-3 py-2.5">
          <div className="truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {m.label}
          </div>
          <div className="mt-1 truncate text-[17px] font-semibold tabular-nums text-foreground">
            {m.value}
          </div>
          {m.delta && <div className="mt-0.5 text-[11px] text-primary">{m.delta}</div>}
          {m.hint && <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{m.hint}</div>}
        </div>
      ))}
    </div>
  );
}

/* ──────────────────────────────── code ──────────────────────────────────── */

function CodeArtifact({ a }: { a: Extract<Artifact, { type: 'code' }> }) {
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <div className="flex items-center gap-2 border-b border-border bg-sunken px-3 py-1.5">
        <Code2 className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="font-mono text-[11px] text-muted-foreground">{a.language || 'code'}</span>
      </div>
      <pre className="console-scroll max-h-80 overflow-auto bg-card p-3 font-mono text-[12px] leading-relaxed text-foreground">
        {a.code}
      </pre>
    </div>
  );
}

/* ──────────────────────────────── report ─────────────────────────────────── */

function ReportArtifact({ a }: { a: Extract<Artifact, { type: 'report' }> }) {
  return (
    <div className="rounded-md border border-border">
      {a.sections.map((s, i) => (
        <div key={i} className={i > 0 ? 'border-t border-border/60' : ''}>
          {s.heading && (
            <div className="bg-sunken px-3 py-1.5 text-[12px] font-semibold text-foreground">
              {s.heading}
            </div>
          )}
          <div className="md-block whitespace-pre-wrap px-3 py-2.5 text-foreground/90">{s.body}</div>
        </div>
      ))}
    </div>
  );
}

/* ──────────────────────────────── chart ──────────────────────────────────── */

function ChartArtifact({ a }: { a: Extract<Artifact, { type: 'chart' }> }) {
  const data = a.data ?? [];
  if (data.length === 0) return null;
  const xKey = a.xKey ?? (data[0] ? Object.keys(data[0])[0] : 'x');
  const isLine = a.chartType === 'line' || a.chartType === 'area';
  const W = 640;
  const H = 220;
  const PAD_L = 44;
  const PAD_B = 26;
  const PAD_T = 10;

  const numericKeys = a.series.map((s) => s.key).filter((k) =>
    data.some((d) => typeof d[k] === 'number')
  );
  if (numericKeys.length === 0) return null;
  const max = Math.max(...data.flatMap((d) => numericKeys.map((k) => Number(d[k]) || 0)), 0.0001);
  const min = Math.min(...data.flatMap((d) => numericKeys.map((k) => Number(d[k]) || 0)), 0);
  const span = max - min || 1;

  const px = (i: number) =>
    PAD_L + (i / Math.max(1, data.length - 1)) * (W - PAD_L - 8);
  const py = (v: number) =>
    PAD_T + (1 - (v - min) / span) * (H - PAD_T - PAD_B);

  const labelEvery = Math.ceil(data.length / 8);

  return (
    <div className="overflow-x-auto rounded-md border border-border bg-card">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full min-w-[480px]" role="img" aria-label={a.title}>
        {/* Gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD_T + f * (H - PAD_T - PAD_B);
          const val = max - f * span;
          return (
            <g key={f}>
              <line x1={PAD_L} x2={W - 8} y1={y} y2={y} className="stroke-border" strokeWidth="1" />
              <text x={PAD_L - 6} y={y + 3.5} textAnchor="end" className="fill-muted-foreground" fontSize="9.5">
                {Math.abs(val) >= 1000 ? `${(val / 1000).toFixed(val >= 10000 ? 0 : 1)}k` : val.toFixed(Math.abs(span) < 10 ? 1 : 0)}
              </text>
            </g>
          );
        })}
        {/* Series */}
        {numericKeys.map((k, si) => {
          const color = `var(--chart-${(si % 5) + 1})`;
          if (isLine) {
            const d = data.map((row, i) => `${i === 0 ? 'M' : 'L'}${px(i).toFixed(1)},${py(Number(row[k]) || 0).toFixed(1)}`).join(' ');
            return (
              <path key={k} d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            );
          }
          const bw = Math.max(6, (W - PAD_L - 8) / data.length / (numericKeys.length + 0.6));
          return (
            <g key={k}>
              {data.map((row, i) => {
                const v = Number(row[k]) || 0;
                const x = PAD_L + (i / data.length) * (W - PAD_L - 8) + si * bw;
                const y0 = py(Math.max(0, min));
                const y1 = py(v);
                return (
                  <rect
                    key={i}
                    x={x}
                    y={Math.min(y0, y1)}
                    width={bw * 0.92}
                    height={Math.max(1, Math.abs(y0 - y1))}
                    fill={color}
                    rx="1.5"
                  />
                );
              })}
            </g>
          );
        })}
        {/* X labels */}
        {data.map((row, i) =>
          i % labelEvery === 0 ? (
            <text key={i} x={px(i)} y={H - 8} textAnchor="middle" className="fill-muted-foreground" fontSize="9.5">
              {String(row[xKey] ?? i).slice(0, 10)}
            </text>
          ) : null
        )}
      </svg>
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-3 border-t border-border bg-sunken px-3 py-2">
        {a.series.map((s, i) => (
          <span key={s.key} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span
              className="h-2 w-2 rounded-[2px]"
              style={{ background: `var(--chart-${(i % 5) + 1})` }}
            />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ─────────────────────────────── renderer ───────────────────────────────── */

export function ArtifactView({ artifact, className }: { artifact: Artifact; className?: string }) {
  if (!artifact || typeof artifact !== 'object' || !('type' in artifact)) return null;
  const Icon =
    artifact.type === 'chart'
      ? LineChart
      : artifact.type === 'table'
        ? Table2
        : artifact.type === 'code'
          ? Code2
          : artifact.type === 'report'
            ? ScrollText
            : LayoutGrid;

  return (
    <figure className={cn('space-y-2', className)}>
      <figcaption className="flex items-center gap-2 text-[12px] font-medium text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {artifact.title}
      </figcaption>
      {artifact.type === 'table' && <TableArtifact a={artifact} />}
      {artifact.type === 'metrics' && <MetricsArtifact a={artifact} />}
      {artifact.type === 'code' && <CodeArtifact a={artifact} />}
      {artifact.type === 'report' && <ReportArtifact a={artifact} />}
      {artifact.type === 'chart' && <ChartArtifact a={artifact} />}
    </figure>
  );
}
