'use client';

/**
 * SystemObservatory - full kernel telemetry: plane health cards, quiet
 * mesh diagram, totals strip, kernel info with live uptime.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import { Activity, Boxes, Cpu, Gauge } from 'lucide-react';
import type { SystemStatus } from '@/types/makos';
import type { AccentName } from './types';
import { cn } from '@/lib/utils';
import { accent, ALL_PLANES, PLANE_TAG } from './theme';
import { CountUp, ErrorLine, FadeIn, KernelLabel, Panel, Skeleton, StatusDot, ViewHeader } from './shared';
import { formatUptime } from './api';

const STATUS_ACCENT: Record<string, AccentName> = {
  nominal: 'emerald',
  degraded: 'rose',
  offline: 'vermilion',
};

const MESH_SIZE = { w: 340, h: 300 };
const MESH_CENTER = { x: MESH_SIZE.w / 2, y: MESH_SIZE.h / 2 + 8 };
const MESH_RADIUS = 108;

function planePosition(plane: string): { x: number; y: number } {
  const idx = ALL_PLANES.indexOf(plane as (typeof ALL_PLANES)[number]);
  const angle = (-90 + idx * 72) * (Math.PI / 180);
  return {
    x: MESH_CENTER.x + MESH_RADIUS * Math.cos(angle),
    y: MESH_CENTER.y + MESH_RADIUS * Math.sin(angle),
  };
}

export function SystemObservatory({
  status,
  statusAt,
  error,
  onRetry,
}: {
  status: SystemStatus | null;
  statusAt: number | null;
  error: string | null;
  onRetry: () => void;
}) {
  // Live uptime ticker: uptimeSec + wall time since last poll.
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const liveUptime =
    status && statusAt
      ? status.uptimeSec + Math.floor((Date.now() - statusAt) / 1000)
      : null;
  void tick; // tick forces re-render for the live second hand

  return (
    <div className="flex h-full flex-col overflow-y-auto pr-1">
      <ViewHeader
        icon={Activity}
        title="System observatory"
        subtitle="Kernel telemetry, plane health and mesh integrity"
        accentName="amber"
        right={
          <button
            type="button"
            onClick={onRetry}
            className="focus-quiet inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[13px] text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100"
          >
            <Activity className="size-3.5" aria-hidden />
            Re-sync
          </button>
        }
      />

      {error && (
        <div className="mt-4">
          <ErrorLine>{error}</ErrorLine>
        </div>
      )}

      {!status && !error && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      )}

      {status && (
        <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1fr_380px]">
          {/* plane health cards */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {status.planes.map((plane, i) => {
                const a = accent(plane.accent);
                const statusAcc = STATUS_ACCENT[plane.status] ?? 'neutral';
                return (
                  <FadeIn key={plane.plane} index={i}>
                    <Panel className="h-full p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[14px] font-medium text-zinc-200">
                          {plane.name}
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${accent(statusAcc).text} ${accent(statusAcc).border}`}
                        >
                          <StatusDot name={statusAcc} pulse={plane.status !== 'nominal'} />
                          {plane.status}
                        </span>
                      </div>
                      <p className="mt-1.5 truncate text-[12px] text-zinc-500">{plane.role}</p>
                      <div className="mt-3">
                        <div className="flex items-baseline justify-between">
                          <span className="text-[12px] text-zinc-500">Load</span>
                          <span className="font-mono text-[12px] tabular-nums text-zinc-300">
                            {Math.round(plane.load)}%
                          </span>
                        </div>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(100, plane.load)}%` }}
                            transition={{ duration: 0.7, delay: 0.1 + i * 0.06, ease: 'easeOut' }}
                            className={`h-full rounded-full ${a.dot}`}
                          />
                        </div>
                      </div>
                      <div className="mt-3 space-y-1">
                        {plane.metrics.slice(0, 3).map((m) => (
                          <div
                            key={m.label}
                            className="flex items-baseline justify-between gap-3"
                          >
                            <span className="text-[12px] text-zinc-500">{m.label}</span>
                            <span className="font-mono text-[12px] tabular-nums text-zinc-300">
                              {m.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </Panel>
                  </FadeIn>
                );
              })}
            </div>

            {/* totals strip */}
            <Panel className="p-4">
              <div className="flex items-center gap-2">
                <Boxes className="size-4 text-zinc-500" aria-hidden />
                <KernelLabel>Kernel totals</KernelLabel>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(
                  [
                    ['Queries', status.totals.queries],
                    ['Documents', status.totals.documents],
                    ['Agent runs', status.totals.agentRuns],
                    ['Tasks', status.totals.tasks],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2.5">
                    <p className="text-[12px] text-zinc-500">{label}</p>
                    <p className="mt-1 text-xl text-zinc-100">
                      <CountUp value={value} />
                    </p>
                  </div>
                ))}
              </div>
            </Panel>

            {/* kernel info */}
            <Panel className="p-4">
              <div className="flex items-center gap-2">
                <Cpu className="size-4 text-zinc-500" aria-hidden />
                <KernelLabel>Kernel</KernelLabel>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                <InfoRow k="Version" v={status.version} />
                <InfoRow k="Kernel" v={status.kernel} />
                <InfoRow k="Build" v="RESTORATION" />
                <InfoRow k="Uptime" v={liveUptime !== null ? formatUptime(liveUptime) : ' - '} highlight />
              </div>
            </Panel>
          </div>

          {/* mesh diagram */}
          <Panel className="flex flex-col p-4">
            <div className="flex items-center gap-2">
              <Gauge className="size-4 text-zinc-500" aria-hidden />
              <KernelLabel>Mesh topology</KernelLabel>
            </div>
            <div className="relative mt-2 flex flex-1 items-center justify-center">
              <svg
                viewBox={`0 0 ${MESH_SIZE.w} ${MESH_SIZE.h}`}
                className="h-auto w-full max-w-[340px]"
                role="img"
                aria-label="Plane mesh topology"
              >
                {/* edges */}
                {status.mesh.edges.map((edge, i) => {
                  const from = planePosition(edge.from);
                  const to = planePosition(edge.to);
                  const strength = Math.max(0.08, Math.min(1, edge.strength));
                  return (
                    <g key={`${edge.from}-${edge.to}-${i}`}>
                      <line
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        stroke="#ffffff"
                        strokeOpacity={0.07 + strength * 0.18}
                        strokeWidth={1}
                      />
                    </g>
                  );
                })}

                {/* core halo - static hairline, no breathing glow */}
                <circle cx={MESH_CENTER.x} cy={MESH_CENTER.y} r={30} fill="rgba(245,158,11,0.04)" />
                <circle
                  cx={MESH_CENTER.x}
                  cy={MESH_CENTER.y}
                  r={30}
                  fill="none"
                  stroke="rgba(245,158,11,0.2)"
                  strokeWidth={1}
                  strokeDasharray="2 4"
                />

                {/* plane nodes */}
                {ALL_PLANES.map((plane) => {
                  const p = planePosition(plane);
                  const st = status.planes.find((x) => x.plane === plane);
                  const a = accent(st?.accent);
                  return (
                    <g key={plane}>
                      <circle cx={p.x} cy={p.y} r={17} fill="rgba(5,6,10,0.9)" stroke={a.hex} strokeOpacity={0.35} strokeWidth={1} />
                      <circle cx={p.x} cy={p.y} r={4} fill={a.hex} fillOpacity={0.85} />
                      <text
                        x={p.x}
                        y={p.y + 32}
                        textAnchor="middle"
                        fill="rgba(255,255,255,0.5)"
                        fontSize={9}
                        fontFamily="var(--font-geist-mono), monospace"
                        letterSpacing={2}
                      >
                        {PLANE_TAG[plane]}
                      </text>
                      <text
                        x={p.x}
                        y={p.y - 24}
                        textAnchor="middle"
                        fill="rgba(255,255,255,0.3)"
                        fontSize={8}
                        fontFamily="var(--font-geist-mono), monospace"
                      >
                        {st ? `${Math.round(st.load)}%` : ''}
                      </text>
                    </g>
                  );
                })}
                <text
                  x={MESH_CENTER.x}
                  y={MESH_CENTER.y + 4}
                  textAnchor="middle"
                  fill="rgba(245,158,11,0.8)"
                  fontSize={9}
                  fontFamily="var(--font-geist-mono), monospace"
                  letterSpacing={3}
                >
                  CORE
                </text>
              </svg>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2.5 text-[12px] text-zinc-500">
              <span>
                Mesh{' '}
                <span className="text-emerald-400/90">
                  {status.mesh.edges.length > 0 ? 'nominal' : ' - '}
                </span>
              </span>
              <span>
                {status.mesh.edges.length} {status.mesh.edges.length === 1 ? 'edge' : 'edges'} live
              </span>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

function InfoRow({ k, v, highlight }: { k: string; v: string; highlight?: boolean }) {
  return (
    <p className="flex items-baseline justify-between gap-3 border-b border-white/[0.05] pb-1.5">
      <span className="text-[12px] text-zinc-500">{k}</span>
      <span
        className={cn(
          'font-mono text-[12px] tabular-nums',
          highlight ? 'text-amber-300' : 'text-zinc-300'
        )}
      >
        {v}
      </span>
    </p>
  );
}
