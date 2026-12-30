'use client';

/**
 * FleetView - the AI FLEET CONSOLE.
 * Mission-control panel for the 50 enterprise AI-company tenants operated by
 * the MAKOS platform: live KPI band, filter toolbar, tenant telemetry grid
 * with health sparklines, per-tenant detail dialog with HUMAIN hand-off.
 * Polls /api/makos/fleet every 20s. Cosmic dark, four accents, no blue.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  Bot,
  Building2,
  ClipboardCopy,
  Database,
  DollarSign,
  HeartPulse,
  Orbit,
  RotateCw,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import type { FleetOverview, FleetTenant } from '@/types/makos';
import { cn } from '@/lib/utils';
import { getFleetOverview, formatNumber } from './api';
import { useMakosStore } from './store';
import { accent } from './theme';
import type { AccentName } from './types';
import { ErrorLine, KernelLabel, StatusDot, ViewHeader } from './shared';

const POLL_MS = 20_000;

/* ----------------------------- color semantics ---------------------------- */

const STATUS_ACCENT: Record<FleetTenant['status'], AccentName> = {
  active: 'emerald',
  deploying: 'amber',
  pausing: 'neutral',
  incident: 'vermilion',
};

const TIER_ACCENT: Record<FleetTenant['tier'], AccentName> = {
  flagship: 'amber',
  scale: 'emerald',
  growth: 'rose',
  pilot: 'neutral',
};

const REGION_ACCENT: Record<string, AccentName> = {
  AMER: 'amber',
  EMEA: 'emerald',
  APAC: 'rose',
  LATAM: 'vermilion',
};

function healthAccent(score: number): AccentName {
  if (score >= 90) return 'emerald';
  if (score >= 75) return 'amber';
  return 'vermilion';
}

/** Subtle accent hover glow for KPI tiles. */
const GLOW_HOVER: Record<AccentName, string> = {
  amber: 'hover:border-amber-400/30 hover:shadow-[0_0_24px_rgba(245,158,11,0.12)]',
  emerald: 'hover:border-emerald-400/30 hover:shadow-[0_0_24px_rgba(16,185,129,0.12)]',
  vermilion: 'hover:border-[#ff4d2e]/30 hover:shadow-[0_0_24px_rgba(255,77,46,0.12)]',
  rose: 'hover:border-rose-400/30 hover:shadow-[0_0_24px_rgba(244,63,94,0.12)]',
  neutral: 'hover:border-white/20 hover:shadow-[0_0_24px_rgba(255,255,255,0.07)]',
};

/* ------------------------------ formatters -------------------------------- */

function formatScore(n: number): string {
  if (!Number.isFinite(n)) return ' - ';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** Gb → Tb once the volume crosses 1000 Gb. */
function formatDataVolume(gb: number): string {
  if (!Number.isFinite(gb)) return ' - ';
  if (gb >= 1000) return `${(gb / 1000).toFixed(1)}TB`;
  return `${Math.round(gb)}GB`;
}

function relativeTime(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return ' - ';
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (sec < 45) return 'JUST NOW';
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}M AGO`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}H AGO`;
  return `${Math.floor(h / 24)}D AGO`;
}

/* ------------------------------- sparkline -------------------------------- */

/** Tiny inline SVG 14-point trend sparkline, stroked in the health color. */
function Sparkline({ points, stroke }: { points: number[]; stroke: string }) {
  if (!Array.isArray(points) || points.length < 2) {
    return <div className="h-9 w-full" aria-hidden="true" />;
  }
  const w = 100;
  const h = 32;
  const pad = 2;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const stepX = (w - pad * 2) / (points.length - 1);
  const coords = points.map((p, i) => {
    const x = pad + i * stepX;
    const y = pad + (h - pad * 2) * (1 - (p - min) / range);
    return [x, y] as const;
  });
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `2,${h - pad} ${line} ${(pad + stepX * (points.length - 1)).toFixed(1)},${h - pad}`;
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="h-9 w-full"
      aria-hidden="true"
      focusable="false"
    >
      <polygon points={area} fill={stroke} opacity={0.12} />
      <polyline
        points={line}
        fill="none"
        stroke={stroke}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/* ------------------------------ status pills ------------------------------ */

function StatusPill({ status, large = false }: { status: FleetTenant['status']; large?: boolean }) {
  const a = accent(STATUS_ACCENT[status]);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded border font-mono uppercase tracking-[0.14em]',
        a.chip,
        large ? 'px-2 py-1 text-[10px]' : 'px-1.5 py-0.5 text-[9px]'
      )}
    >
      <span
        className={cn(
          'inline-block size-[6px] shrink-0 rounded-full',
          a.dot,
          status === 'incident' && 'animate-pulse'
        )}
      />
      {status}
    </span>
  );
}

function TierBadge({ tier }: { tier: FleetTenant['tier'] }) {
  const a = accent(TIER_ACCENT[tier]);
  return (
    <Badge
      variant="outline"
      className={cn('px-1.5 font-mono text-[9px] uppercase tracking-[0.14em]', a.chip)}
    >
      {tier}
    </Badge>
  );
}

function RegionBadge({ region }: { region: string }) {
  const a = accent(REGION_ACCENT[region] ?? 'neutral');
  return (
    <Badge
      variant="outline"
      className={cn('px-1.5 font-mono text-[9px] uppercase tracking-[0.14em]', a.chip)}
    >
      {region}
    </Badge>
  );
}

/* --------------------------------- dialog --------------------------------- */

function TenantDialog({
  tenant,
  onAskHumain,
  onCopyTelemetry,
}: {
  tenant: FleetTenant;
  onAskHumain: (t: FleetTenant) => void;
  onCopyTelemetry: (t: FleetTenant) => void;
}) {
  const hAccent = healthAccent(tenant.healthScore);
  const h = accent(hAccent);
  const trend = Array.isArray(tenant.trend) ? tenant.trend : [];
  const chartData = trend.map((v, i) => ({ day: `D${i + 1}`, v }));
  const trendDelta =
    trend.length >= 2 ? Math.round((trend[trend.length - 1] - trend[0]) * 10) / 10 : 0;

  const metrics: { label: string; value: string; accentName?: AccentName }[] = [
    { label: 'HEALTH SCORE', value: formatScore(tenant.healthScore), accentName: hAccent },
    { label: 'AGENTS', value: tenant.agentsCount.toLocaleString() },
    { label: 'MODELS', value: tenant.modelsCount.toLocaleString() },
    { label: 'MONTHLY SPEND', value: `$${Math.round(tenant.monthlySpend / 1000)}K` },
    { label: 'MRR', value: `$${formatNumber(tenant.mrrUsd)}` },
    { label: 'UPTIME', value: `${tenant.uptimePct.toFixed(2)}%` },
    {
      label: 'INCIDENTS 30D',
      value: String(tenant.incidents30d),
      accentName: tenant.incidents30d > 0 ? 'vermilion' : undefined,
    },
    { label: 'DATA VOLUME', value: formatDataVolume(tenant.dataVolumeGb) },
    {
      label: 'TREND Δ 14D',
      value: `${trendDelta >= 0 ? '+' : ''}${trendDelta.toFixed(1)}`,
      accentName: trendDelta >= 0 ? 'emerald' : 'vermilion',
    },
    { label: 'LAST ACTIVITY', value: relativeTime(tenant.lastActivity) },
  ];

  return (
    <DialogContent className="max-h-[85vh] overflow-y-auto border-white/10 bg-[var(--mk-panel)] sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2.5 font-mono text-sm uppercase tracking-widest">
          <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-white/60">
            {tenant.code}
          </span>
          <span className="text-white/90">{tenant.name}</span>
        </DialogTitle>
        <DialogDescription className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/40">
          {tenant.sector} · ENTERPRISE TENANT TELEMETRY
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={tenant.status} large />
        <TierBadge tier={tenant.tier} />
        <RegionBadge region={tenant.region} />
        <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
          LAST ACTIVITY {relativeTime(tenant.lastActivity)}
        </span>
      </div>

      {/* health trend instrument */}
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
        <div className="flex items-baseline justify-between">
          <KernelLabel>HEALTH TREND · 14 SAMPLES</KernelLabel>
          <span className={cn('font-mono text-lg tabular-nums leading-none', h.text)}>
            {formatScore(tenant.healthScore)}
          </span>
        </div>
        <div className="mt-2 h-[160px] w-full" role="img" aria-label={`Health trend chart for ${tenant.name}`}>
          {chartData.length >= 2 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id={`fleet-health-${tenant.id}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={h.hex} stopOpacity={0.32} />
                    <stop offset="100%" stopColor={h.hex} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis
                  dataKey="day"
                  tick={false}
                  tickLine={false}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                />
                <YAxis
                  domain={['dataMin - 2', 'dataMax + 2']}
                  width={30}
                  tick={{ fill: 'rgba(255,255,255,0.35)', fontSize: 9, fontFamily: 'monospace' }}
                  tickLine={false}
                  axisLine={false}
                />
                <RTooltip
                  cursor={{ stroke: 'rgba(255,255,255,0.16)' }}
                  contentStyle={{
                    background: '#0a0c12',
                    border: '1px solid rgba(255,255,255,0.09)',
                    borderRadius: 8,
                    fontSize: 11,
                    fontFamily: 'monospace',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                  }}
                  labelStyle={{ color: 'rgba(255,255,255,0.4)' }}
                  itemStyle={{ color: h.hex }}
                  labelFormatter={(label) => `SAMPLE ${label}`}
                  formatter={(value) => [`${value}`, 'HEALTH'] as [string, string]}
                />
                <Area
                  type="monotone"
                  dataKey="v"
                  stroke={h.hex}
                  strokeWidth={1.8}
                  fill={`url(#fleet-health-${tenant.id})`}
                  isAnimationActive={false}
                  dot={false}
                  activeDot={{ r: 3, fill: h.hex, stroke: '#0a0c12', strokeWidth: 1.5 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center">
              <KernelLabel>NO TREND SAMPLES</KernelLabel>
            </div>
          )}
        </div>
      </div>

      {/* full metrics grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2"
          >
            <KernelLabel>{m.label}</KernelLabel>
            <p
              className={cn(
                'mt-1 font-mono text-sm tabular-nums text-white/85',
                m.accentName && accent(m.accentName).text
              )}
            >
              {m.value}
            </p>
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2">
        <KernelLabel>PRIMARY USE</KernelLabel>
        <p className="mt-1 text-xs leading-relaxed text-white/60">{tenant.primaryUse}</p>
      </div>

      <DialogFooter className="gap-2">
        <Button
          variant="outline"
          onClick={() => onCopyTelemetry(tenant)}
          className="h-11 border-white/15 bg-transparent font-mono text-[11px] uppercase tracking-[0.14em] text-white/70 hover:border-white/30 hover:bg-white/[0.04] hover:text-white/90"
        >
          <ClipboardCopy className="size-3.5" />
          COPY TELEMETRY
        </Button>
        <Button
          onClick={() => onAskHumain(tenant)}
          className="h-11 bg-amber-400 font-mono text-[11px] uppercase tracking-[0.14em] text-[#05060a] shadow-[0_0_20px_rgba(245,158,11,0.22)] hover:bg-amber-300"
        >
          <Sparkles className="size-3.5" />
          ASK HUMAIN ABOUT THIS TENANT
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/* ------------------------------ tenant card ------------------------------- */

function TenantCard({
  tenant,
  index,
  onOpen,
}: {
  tenant: FleetTenant;
  index: number;
  onOpen: (id: string) => void;
}) {
  const hAccent = healthAccent(tenant.healthScore);
  const h = accent(hAccent);
  const incident = tenant.status === 'incident';
  const trend = Array.isArray(tenant.trend) ? tenant.trend : [];

  const meta: { label: string; value: string; warn?: boolean }[] = [
    { label: 'AGENTS', value: tenant.agentsCount.toLocaleString() },
    { label: 'MODELS', value: tenant.modelsCount.toLocaleString() },
    { label: 'SPEND', value: `$${Math.round(tenant.monthlySpend / 1000)}K/MO` },
    { label: 'UPTIME', value: `${tenant.uptimePct.toFixed(2)}%` },
    {
      label: 'INCIDENTS',
      value: String(tenant.incidents30d),
      warn: tenant.incidents30d > 0,
    },
    { label: 'DATA', value: formatDataVolume(tenant.dataVolumeGb) },
  ];

  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.025, 0.5), duration: 0.28, ease: 'easeOut' }}
      whileHover={{ y: -3, transition: { type: 'spring', stiffness: 400, damping: 30 } }}
      onClick={() => onOpen(tenant.id)}
      aria-label={`Open fleet tenant detail for ${tenant.code} ${tenant.name}, sector ${tenant.sector}, health ${formatScore(tenant.healthScore)}`}
      className={cn(
        'group relative flex w-full flex-col rounded-xl border bg-white/[0.03] p-4 text-left backdrop-blur transition-colors',
        'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400/50',
        incident
          ? 'border-[#ff4d2e]/25 border-l-[3px] border-l-[#ff4d2e]/80 hover:border-[#ff4d2e]/40'
          : 'border-white/[0.07] hover:border-white/[0.16]'
      )}
    >
      {/* header row */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="shrink-0 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.12em] text-white/60">
              {tenant.code}
            </span>
            <span className="truncate text-sm font-semibold text-white/90">{tenant.name}</span>
          </div>
          <span className="mt-1 block truncate font-mono text-[10px] uppercase tracking-[0.14em] text-white/35">
            {tenant.sector}
          </span>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <TierBadge tier={tenant.tier} />
          <StatusPill status={tenant.status} />
        </div>
      </div>

      {/* health bar */}
      <div className="mt-3">
        <div className="flex items-baseline justify-between">
          <KernelLabel>HEALTH</KernelLabel>
          <span className={cn('font-mono text-xs tabular-nums', h.text)}>
            {formatScore(tenant.healthScore)}
          </span>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${Math.max(2, Math.min(100, tenant.healthScore))}%` }}
            transition={{ duration: 0.6, ease: 'easeOut', delay: 0.1 }}
            className="h-full rounded-full"
            style={{ background: `linear-gradient(90deg, ${h.hex}66, ${h.hex})` }}
          />
        </div>
      </div>

      {/* meta grid 2 rows x 3 */}
      <div className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2 border-t border-white/[0.06] pt-3">
        {meta.map((m) => (
          <div key={m.label} className="min-w-0">
            <KernelLabel>{m.label}</KernelLabel>
            <span
              className={cn(
                'mt-0.5 block truncate font-mono text-[11px] tabular-nums text-white/80',
                m.warn && 'text-[#ff6a4d]'
              )}
            >
              {m.value}
            </span>
          </div>
        ))}
      </div>

      {/* primary use + trend sparkline */}
      <span
        className="mt-3 block line-clamp-1 text-[11px] text-white/50"
        title={tenant.primaryUse}
      >
        {tenant.primaryUse}
      </span>
      <div className="mt-1.5">
        <Sparkline points={trend} stroke={h.hex} />
      </div>

      {/* footer */}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
        <RegionBadge region={tenant.region} />
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-white/35">
          {relativeTime(tenant.lastActivity)}
        </span>
      </div>
    </motion.button>
  );
}

/* -------------------------------- main view ------------------------------- */

const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: 'health-desc', label: 'HEALTH HIGH→LOW' },
  { value: 'health-asc', label: 'HEALTH LOW→HIGH' },
  { value: 'spend-desc', label: 'SPEND HIGH→LOW' },
  { value: 'agents-desc', label: 'AGENTS HIGH→LOW' },
  { value: 'name-asc', label: 'NAME A→Z' },
];

const STATUS_ORDER: FleetTenant['status'][] = ['active', 'deploying', 'pausing', 'incident'];

export function FleetView() {
  const { toast } = useToast();

  const [data, setData] = React.useState<FleetOverview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [syncedAt, setSyncedAt] = React.useState<number | null>(null);
  const [firstLoad, setFirstLoad] = React.useState(true);

  const [sector, setSector] = React.useState('all');
  const [status, setStatus] = React.useState('all');
  const [search, setSearch] = React.useState('');
  const [sort, setSort] = React.useState('health-desc');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  /* live telemetry poll */
  const load = React.useCallback(async (silent: boolean) => {
    if (!silent) setError(null);
    try {
      const overview = await getFleetOverview();
      if (!overview || !Array.isArray(overview.tenants)) {
        throw new Error('Malformed fleet payload');
      }
      setData(overview);
      setSyncedAt(Date.now());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fleet telemetry unavailable');
    } finally {
      setFirstLoad(false);
    }
  }, []);

  React.useEffect(() => {
    void load(false);
    const timer = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const tenants = data?.tenants ?? [];
  const sectors = data?.sectors ?? [];

  const statusCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of tenants) counts[t.status] = (counts[t.status] ?? 0) + 1;
    return counts;
  }, [tenants]);

  const sectorCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of tenants) counts[t.sector] = (counts[t.sector] ?? 0) + 1;
    return counts;
  }, [tenants]);

  const visible = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = tenants.filter(
      (t) =>
        (sector === 'all' || t.sector === sector) &&
        (status === 'all' || t.status === status) &&
        (!q ||
          t.name.toLowerCase().includes(q) ||
          t.code.toLowerCase().includes(q) ||
          t.primaryUse.toLowerCase().includes(q))
    );
    const sorted = [...filtered];
    switch (sort) {
      case 'health-asc':
        sorted.sort((a, b) => a.healthScore - b.healthScore);
        break;
      case 'spend-desc':
        sorted.sort((a, b) => b.monthlySpend - a.monthlySpend);
        break;
      case 'agents-desc':
        sorted.sort((a, b) => b.agentsCount - a.agentsCount);
        break;
      case 'name-asc':
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      default:
        sorted.sort((a, b) => b.healthScore - a.healthScore);
    }
    return sorted;
  }, [tenants, sector, status, search, sort]);

  const selected = React.useMemo(
    () => tenants.find((t) => t.id === selectedId) ?? null,
    [tenants, selectedId]
  );

  const filtersActive = sector !== 'all' || status !== 'all' || search.trim() !== '';
  const clearFilters = () => {
    setSector('all');
    setStatus('all');
    setSearch('');
  };

  /* dialog actions */
  const askHumain = (t: FleetTenant) => {
    const setView = useMakosStore.getState().setView;
    const setChatDraft = useMakosStore.getState().setChatDraft;
    setChatDraft(
      `Analyze fleet tenant ${t.code} ${t.name}: health ${formatScore(t.healthScore)}, status ${t.status}, ${t.agentsCount} agents, $${Math.round(t.monthlySpend / 1000)}K/mo spend, ${t.incidents30d} incidents in 30d. Diagnose the risks and recommend interventions.`
    );
    setView('chat');
    setSelectedId(null);
    toast({
      title: 'FLEET → HUMAIN',
      description: `Analysis draft loaded for ${t.code} ${t.name}.`,
    });
  };

  const copyTelemetry = async (t: FleetTenant) => {
    const payload = {
      source: 'MAKOS AI FLEET CONSOLE',
      tenant: {
        code: t.code,
        name: t.name,
        sector: t.sector,
        region: t.region,
        tier: t.tier,
        status: t.status,
      },
      telemetry: {
        healthScore: t.healthScore,
        agentsCount: t.agentsCount,
        modelsCount: t.modelsCount,
        monthlySpendUsd: t.monthlySpend,
        mrrUsd: t.mrrUsd,
        uptimePct: t.uptimePct,
        incidents30d: t.incidents30d,
        dataVolumeGb: t.dataVolumeGb,
        primaryUse: t.primaryUse,
        trend14d: t.trend,
        lastActivity: t.lastActivity,
      },
      capturedAt: new Date().toISOString(),
    };
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      toast({
        title: 'TELEMETRY COPIED',
        description: `${t.code} ${t.name} - full telemetry JSON on clipboard.`,
      });
    } catch {
      toast({
        title: 'COPY FAILED',
        description: 'Clipboard unavailable in this context.',
        variant: 'destructive',
      });
    }
  };

  /* KPI band */
  const k = data?.kpis;
  const kpis = k
    ? ([
        {
          label: 'TENANTS',
          value: k.tenants.toLocaleString(),
          hint: `${k.sectors} SECTORS`,
          icon: Building2,
          accentName: 'amber' as AccentName,
        },
        {
          label: 'ACTIVE',
          value: k.active.toLocaleString(),
          hint: null,
          icon: Activity,
          accentName: 'emerald' as AccentName,
        },
        {
          label: 'INCIDENTS',
          value: k.incidents.toLocaleString(),
          hint: null,
          icon: AlertTriangle,
          accentName: (k.incidents > 0 ? 'vermilion' : 'neutral') as AccentName,
        },
        {
          label: 'FLEET HEALTH',
          value: `${formatScore(k.avgHealth)}%`,
          hint: null,
          icon: HeartPulse,
          accentName: healthAccent(k.avgHealth),
        },
        {
          label: 'MONTHLY SPEND',
          value: `$${formatNumber(k.totalSpend)}`,
          hint: null,
          icon: DollarSign,
          accentName: 'amber' as AccentName,
        },
        {
          label: 'FLEET MRR',
          value: `$${formatNumber(k.totalMrr)}`,
          hint: null,
          icon: TrendingUp,
          accentName: 'emerald' as AccentName,
        },
        {
          label: 'AGENTS DEPLOYED',
          value: k.totalAgents.toLocaleString(),
          hint: `${k.totalModels} MODELS`,
          icon: Bot,
          accentName: 'rose' as AccentName,
        },
        {
          label: 'DATA VOLUME',
          value: formatDataVolume(k.totalDataGb),
          hint: null,
          icon: Database,
          accentName: 'vermilion' as AccentName,
        },
      ] satisfies { label: string; value: string; hint: string | null; icon: typeof Building2; accentName: AccentName }[])
    : [];

  const subtitle = data
    ? `${data.kpis.tenants} ENTERPRISE TENANTS · ${data.kpis.sectors} SECTORS · LIVE TELEMETRY`
    : 'enterprise tenant constellation · live telemetry';

  return (
    <div className="flex h-full flex-col">
      <ViewHeader
        tag="FLEET"
        title="AI FLEET CONSOLE"
        subtitle={subtitle}
        accentName="amber"
        right={
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em]',
                error && data
                  ? 'border-amber-400/30 bg-amber-400/10 text-amber-400'
                  : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-400'
              )}
              title={syncedAt ? `Last sync ${new Date(syncedAt).toLocaleTimeString()}` : undefined}
            >
              <StatusDot name={error && data ? 'amber' : 'emerald'} pulse={!!error} />
              {error && data ? 'SYNC DEGRADED' : `LIVE · ${POLL_MS / 1000}S POLL`}
            </span>
            <button
              type="button"
              onClick={() => void load(false)}
              aria-label="Re-sync fleet telemetry"
              className="flex h-11 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3 font-mono text-[10px] uppercase tracking-widest text-white/50 transition-colors hover:border-white/25 hover:text-white/80"
            >
              <RotateCw className="size-3" />
              RE-SYNC
            </button>
          </div>
        }
      />

      {/* hard failure - no snapshot at all */}
      {!data && error && !firstLoad && (
        <div className="mt-4 flex flex-col items-start gap-3">
          <ErrorLine>{error}</ErrorLine>
          <Button
            variant="outline"
            onClick={() => void load(false)}
            className="h-11 border-white/15 bg-transparent font-mono text-[11px] uppercase tracking-[0.14em] text-white/70 hover:border-white/30 hover:bg-white/[0.04]"
          >
            <RotateCw className="size-3.5" />
            RETRY SYNC
          </Button>
        </div>
      )}

      {/* first-load skeletons */}
      {firstLoad && !data && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 2xl:grid-cols-8">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-[88px] rounded-xl bg-white/[0.04]" />
            ))}
          </div>
          <Skeleton className="h-14 rounded-xl bg-white/[0.04]" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-64 rounded-xl bg-white/[0.04]" />
            ))}
          </div>
        </div>
      )}

      {data && (
        <>
          {/* stale-data warning strip (poll failed after a good snapshot) */}
          {error && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.16em] text-amber-400">
              <AlertTriangle className="size-3.5 shrink-0" />
              TELEMETRY SYNC FAILED - SHOWING LAST GOOD SNAPSHOT
            </div>
          )}

          {/* KPI band */}
          <div
            className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4 2xl:grid-cols-8"
            role="list"
            aria-label="Fleet key performance indicators"
          >
            {kpis.map((kpi, i) => {
              const a = accent(kpi.accentName);
              const Icon = kpi.icon;
              return (
                <motion.div
                  key={kpi.label}
                  role="listitem"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.04, duration: 0.28, ease: 'easeOut' }}
                  className={cn(
                    'relative flex items-start justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] p-4 backdrop-blur transition-all',
                    GLOW_HOVER[kpi.accentName]
                  )}
                >
                  <div className="min-w-0">
                    <KernelLabel>{kpi.label}</KernelLabel>
                    <p className="mt-2 font-mono text-2xl tabular-nums leading-none text-white/90">
                      {kpi.value}
                    </p>
                    {kpi.hint && (
                      <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.14em] text-white/30">
                        {kpi.hint}
                      </p>
                    )}
                  </div>
                  <span
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-lg border',
                      a.bgSoft,
                      a.border
                    )}
                    aria-hidden="true"
                  >
                    <Icon className={cn('size-4', a.text)} />
                  </span>
                </motion.div>
              );
            })}
          </div>

          {/* filter toolbar */}
          <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 backdrop-blur">
            <div className="flex items-center gap-3 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
              <div className="relative w-44 shrink-0 sm:w-56">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-white/30"
                  aria-hidden="true"
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="SEARCH NAME · CODE · USE"
                  aria-label="Search fleet tenants by name, code or primary use"
                  className="h-9 border-white/10 bg-white/[0.03] pl-9 font-mono text-xs text-white/80 placeholder:text-white/25"
                />
              </div>

              <Select value={sector} onValueChange={setSector}>
                <SelectTrigger
                  aria-label="Filter tenants by sector"
                  className="h-9 w-[170px] shrink-0 border-white/10 bg-white/[0.03] font-mono text-[11px] text-white/70"
                >
                  <SelectValue placeholder="SECTOR" />
                </SelectTrigger>
                <SelectContent className="max-h-72 border-white/10 bg-[var(--mk-panel)]">
                  <SelectItem value="all" className="font-mono text-xs">
                    ALL SECTORS ({tenants.length})
                  </SelectItem>
                  {sectors.map((s) => (
                    <SelectItem key={s} value={s} className="font-mono text-xs">
                      {s.toUpperCase()} ({sectorCounts[s] ?? 0})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger
                  aria-label="Filter tenants by status"
                  className="h-9 w-[150px] shrink-0 border-white/10 bg-white/[0.03] font-mono text-[11px] text-white/70"
                >
                  <SelectValue placeholder="STATUS" />
                </SelectTrigger>
                <SelectContent className="border-white/10 bg-[var(--mk-panel)]">
                  <SelectItem value="all" className="font-mono text-xs">
                    ALL STATUSES ({tenants.length})
                  </SelectItem>
                  {STATUS_ORDER.map((s) => (
                    <SelectItem key={s} value={s} className="font-mono text-xs">
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            'inline-block size-[6px] rounded-full',
                            accent(STATUS_ACCENT[s]).dot
                          )}
                        />
                        {s.toUpperCase()} ({statusCounts[s] ?? 0})
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={sort} onValueChange={setSort}>
                <SelectTrigger
                  aria-label="Sort tenants"
                  className="h-9 w-[176px] shrink-0 border-white/10 bg-white/[0.03] font-mono text-[11px] text-white/70"
                >
                  <SelectValue placeholder="SORT" />
                </SelectTrigger>
                <SelectContent className="border-white/10 bg-[var(--mk-panel)]">
                  {SORT_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value} className="font-mono text-xs">
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="ml-auto flex shrink-0 items-center gap-2 pl-1">
                <KernelLabel aria-live="polite">
                  SHOWING {visible.length} / {tenants.length}
                </KernelLabel>
                {filtersActive && (
                  <Button
                    variant="outline"
                    onClick={clearFilters}
                    aria-label="Clear all fleet filters"
                    className="h-9 border-white/15 bg-transparent font-mono text-[10px] uppercase tracking-[0.14em] text-white/60 hover:border-white/30 hover:bg-white/[0.04] hover:text-white/90"
                  >
                    CLEAR
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* tenant grid / empty state */}
          {visible.length === 0 ? (
            <div className="mt-8 flex flex-col items-center gap-3 py-16 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.03]">
                <Orbit className="size-6 text-white/30" aria-hidden="true" />
              </div>
              <KernelLabel className="text-white/50">NO TENANTS MATCH</KernelLabel>
              <p className="max-w-sm text-xs leading-relaxed text-white/40">
                Adjust the sector, status or search query to re-acquire fleet signals.
              </p>
              <Button
                variant="outline"
                onClick={clearFilters}
                className="mt-1 h-11 border-white/15 bg-transparent font-mono text-[11px] uppercase tracking-[0.14em] text-white/70 hover:border-white/30 hover:bg-white/[0.04] hover:text-white/90"
              >
                CLEAR FILTERS
              </Button>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-4 pb-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {visible.map((t, i) => (
                <TenantCard key={t.id} tenant={t} index={i} onOpen={setSelectedId} />
              ))}
            </div>
          )}
        </>
      )}

      {/* tenant detail dialog */}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      >
        {selected && (
          <TenantDialog
            tenant={selected}
            onAskHumain={askHumain}
            onCopyTelemetry={(t) => void copyTelemetry(t)}
          />
        )}
      </Dialog>
    </div>
  );
}
