'use client';

// ═══════════════════════════════════════════════════════════════════════════
// system-observatory.tsx — Kernel observatory: plane health (w/ latency
// sparklines + history chart) · the living mesh map · MCP tool registry with
// LIVE INVOCATION UI · artifact gallery (filterable) · audit trail · usage
// metering with CSV export.
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity, Network, Wrench, GalleryHorizontal, ScrollText, Zap, Download,
  Play, Loader2, X, Copy, ChevronDown, History, KeyRound, Plus, Check, Eye, EyeOff,
  Brain, Trash2, ArrowUp, ArrowDown, Filter, Sparkles, Terminal, MessageSquarePlus,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Input } from '@/components/ui/input';
import {
  makos, formatBytes, timeAgo, formatDuration,
  type ArtifactView, type McpToolView, type SourceView, type ChartSpecView,
  type ApiKeyView, type MemoryEntryView,
} from '@/lib/makos-client';
import { Section, Stat, PlaneBadge, EmptyState, Mono, ChartRenderer } from './legacy-shared';

interface HealthProp {
  uptimeMs: number;
  planes: Array<{
    plane: string; healthy: boolean; circuitOpen: boolean; latencyEmaMs: number;
    totalCalls: number; totalErrors: number; lastError?: string;
  }>;
  tokensUsed: number;
  llmCalls: number;
  eventsProcessed: number;
  activeThreads: number;
  version: string;
  meshEdges?: Array<{ edge: string; description: string }>;
  mcpTools?: McpToolView[];
  vectorProviders?: Array<{ id: string; label: string; embedded: boolean; default: boolean }>;
}

const PLANE_GLYPHS: Record<string, string> = { core: '◉', mercury: '◇', venus: '◈', mars: '▲' };
const MAX_LATENCY_SAMPLES = 48;

/**
 * Build a ready-to-run curl example for a freshly-minted key, targeting a
 * representative endpoint for the first granted read-style scope. This makes
 * the programmatic surface immediately tangible at mint time.
 */
function buildCurlExample(plaintext: string, scopes: string[]): string {
  const GET_EXAMPLES: Record<string, string> = {
    'data:read': '/api/makos/mercury/sources',
    'chat:read': '/api/makos/chat/threads',
    'knowledge:read': '/api/makos/venus/documents',
    'action:files': '/api/makos/mars/files',
    'workflows:run': '/api/makos/workflows',
    'admin:read': '/api/makos/admin/audit',
  };
  const first = scopes.find((s) => GET_EXAMPLES[s]) ?? scopes[0];
  const path = GET_EXAMPLES[first] ?? '/api/makos/system/health';
  return `curl -H "Authorization: Bearer ${plaintext}" \\\n  http://localhost:3000${path}`;
}

export function SystemObservatory({
  health,
  onRefreshHealth,
  onRecallMemory,
}: {
  health: HealthProp | null;
  onRefreshHealth: () => void;
  /** Recall a hippocampus entry into the Command Center composer (cross-plane hand-off). */
  onRecallMemory?: (content: string, plane: string, entryType: string) => void;
}) {
  const [artifacts, setArtifacts] = useState<ArtifactView[]>([]);
  const [audit, setAudit] = useState<Array<{ id: string; plane: string; action: string; status: string; details: Record<string, unknown>; createdAt: string }>>([]);
  const [usage, setUsage] = useState<{
    byPlane: Array<{ plane: string; tokens: number; calls: number; costUsd: number }>;
    byModel: Array<{ model: string; tokens: number; calls: number; costUsd: number }>;
  } | null>(null);
  const [events, setEvents] = useState<Array<{ id: string; name: string; plane?: string; payload: Record<string, unknown>; at: string }>>([]);

  // ── API key management state (unified api-keys pattern) ──────
  const [apiKeys, setApiKeys] = useState<ApiKeyView[]>([]);
  const [keyCreating, setKeyCreating] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyScopes, setNewKeyScopes] = useState<string[]>(['chat:write']);
  const [freshlyMintedKey, setFreshlyMintedKey] = useState<{
    name: string; plaintext: string; prefix: string; scopes: string[];
  } | null>(null);
  const [revealKeyId, setRevealKeyId] = useState<string | null>(null);

  // ── Cross-plane hippocampus state (MemoryEntry introspection) ──────────
  const [memories, setMemories] = useState<MemoryEntryView[]>([]);
  const [memoryByPlane, setMemoryByPlane] = useState<Array<{ plane: string; count: number }>>([]);
  const [memoryByType, setMemoryByType] = useState<Array<{ entryType: string; count: number }>>([]);
  const [memoryTotal, setMemoryTotal] = useState(0);
  const [memoryPlaneFilter, setMemoryPlaneFilter] = useState<string>('all');
  const [memoryTypeFilter, setMemoryTypeFilter] = useState<string>('all');
  const [memoryMinImportance, setMemoryMinImportance] = useState<number>(0);
  const [memoryQuery, setMemoryQuery] = useState('');
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryBoostId, setMemoryBoostId] = useState<string | null>(null);
  const [memoryBoostValue, setMemoryBoostValue] = useState<number>(0.5);

  const AVAILABLE_KEY_SCOPES: Array<{ id: string; label: string; hint: string; plane: string }> = [
    { id: 'chat:write', label: 'chat:write', hint: 'Send messages + plan', plane: 'core' },
    { id: 'chat:read', label: 'chat:read', hint: 'Read thread history', plane: 'core' },
    { id: 'data:read', label: 'data:read', hint: 'SQL query + analyze', plane: 'mercury' },
    { id: 'data:write', label: 'data:write', hint: 'Create datasources', plane: 'mercury' },
    { id: 'knowledge:read', label: 'knowledge:read', hint: 'RAG query', plane: 'venus' },
    { id: 'knowledge:write', label: 'knowledge:write', hint: 'Ingest + rechunk', plane: 'venus' },
    { id: 'action:execute', label: 'action:execute', hint: 'Sandbox + browser', plane: 'mars' },
    { id: 'action:files', label: 'action:files', hint: 'File ops', plane: 'mars' },
    { id: 'workflows:run', label: 'workflows:run', hint: 'Run AWEL DAGs', plane: 'mercury' },
    { id: 'workflows:write', label: 'workflows:write', hint: 'Create / edit DAGs', plane: 'mercury' },
    { id: 'mcp:call', label: 'mcp:call', hint: 'Invoke MCP tools', plane: 'core' },
    { id: 'admin:read', label: 'admin:read', hint: 'Audit + usage', plane: 'core' },
  ];

  // ── Latency history (sampled on every health refresh) ─────
  const [latencyHistory, setLatencyHistory] = useState<Array<Record<string, number>>>(
    () => [{}]
  );
  const lastSampledUptime = useRef<number>(-1);

  useEffect(() => {
    if (!health) return;
    // One sample per distinct kernel-uptime observation.
    if (health.uptimeMs === lastSampledUptime.current) return;
    lastSampledUptime.current = health.uptimeMs;
    const sample: Record<string, number> = {};
    health.planes.forEach((p) => { sample[p.plane] = p.latencyEmaMs; });
    const t = setTimeout(() => {
      setLatencyHistory((prev) => [...prev, sample].slice(-MAX_LATENCY_SAMPLES));
    }, 0);
    return () => clearTimeout(t);
  }, [health]);

  const refresh = useCallback(async () => {
    try {
      const [artifactList, auditList, usageData, eventData, keyList] = await Promise.all([
        makos.artifacts(),
        makos.audit(),
        makos.usage(),
        makos.events(),
        makos.apiKeys().catch(() => ({ keys: [] as ApiKeyView[] })),
      ]);
      setArtifacts(artifactList);
      setAudit(auditList);
      setUsage(usageData);
      setEvents(eventData.events);
      setApiKeys(keyList.keys ?? []);
    } catch {
      /* observatory is read-only best effort */
    }
  }, []);

  // ── Memory hippocampus loader (applies current filters) ─────────────────
  const refreshMemories = useCallback(async () => {
    setMemoryLoading(true);
    try {
      const result = await makos.memories({
        plane: memoryPlaneFilter !== 'all' ? memoryPlaneFilter : undefined,
        entryType: memoryTypeFilter !== 'all' ? memoryTypeFilter : undefined,
        minImportance: memoryMinImportance > 0 ? memoryMinImportance : undefined,
        query: memoryQuery.trim() || undefined,
        limit: 80,
      });
      setMemories(result.memories);
      setMemoryByPlane(result.byPlane);
      setMemoryByType(result.byType);
      setMemoryTotal(result.total);
    } catch {
      // best-effort — silent
    } finally {
      setMemoryLoading(false);
    }
  }, [memoryPlaneFilter, memoryTypeFilter, memoryMinImportance, memoryQuery]);

  useEffect(() => {
    void refreshMemories();
  }, [refreshMemories]);

  const boostMemory = useCallback(async (id: string, importance: number) => {
    try {
      await makos.boostMemory(id, importance);
      setMemories((prev) => prev.map((m) => m.id === id ? { ...m, importance } : m));
      toast.success('Memory importance set', { description: `Boosted to ${(importance * 100).toFixed(0)}%` });
      setMemoryBoostId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to boost memory');
    }
  }, []);

  const deleteMemory = useCallback(async (id: string) => {
    if (!confirm('Delete this memory? The cross-plane hippocampus will forget it permanently.')) return;
    try {
      await makos.deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
      setMemoryTotal((prev) => Math.max(0, prev - 1));
      toast.success('Memory deleted', { description: 'Removed from the hippocampus' });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete memory');
    }
  }, []);

  // ── API key actions ──────────────────────────────────────────────────────
  const toggleScope = (scope: string) => {
    setNewKeyScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const createKey = useCallback(async () => {
    const name = newKeyName.trim();
    if (!name) { toast.error('Name is required'); return; }
    if (newKeyScopes.length === 0) { toast.error('Pick at least one scope'); return; }
    setKeyCreating(true);
    try {
      const result = await makos.createApiKey(name, newKeyScopes);
      setFreshlyMintedKey({
        name: result.name,
        plaintext: result.plaintext,
        prefix: result.prefix,
        scopes: newKeyScopes,
      });
      setNewKeyName('');
      setNewKeyScopes(['chat:write']);
      toast.success('API key minted', {
        description: `${result.prefix}… · copy the plaintext now — it won't be shown again.`,
        duration: 6000,
      });
      await refresh();
    } catch (err) {
      toast.error('Mint failed', { description: err instanceof Error ? err.message : '' });
    } finally {
      setKeyCreating(false);
    }
  }, [newKeyName, newKeyScopes, refresh]);

  const revokeKey = useCallback(async (id: string, name: string) => {
    if (!confirm(`Revoke "${name}"? Existing requests using this key will start failing immediately.`)) return;
    try {
      await makos.revokeApiKey(id);
      toast.success('Key revoked', { description: `${name} is no longer valid.` });
      await refresh();
    } catch (err) {
      toast.error('Revoke failed', { description: err instanceof Error ? err.message : '' });
    }
  }, [refresh]);

  const copyToClipboard = useCallback((text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(
      () => toast.success(`${label} copied`),
      () => toast.error('Clipboard unavailable', { description: 'Select the text and copy manually.' }),
    );
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), 15_000);
    return () => {
      clearTimeout(t);
      clearInterval(timer);
    };
  }, [refresh]);

  const [selectedArtifact, setSelectedArtifact] = useState<ArtifactView | null>(null);
  // Artifact gallery filters
  const [artifactPlaneFilter, setArtifactPlaneFilter] = useState<string>('all');
  const [artifactTypeFilter, setArtifactTypeFilter] = useState<string>('all');

  const artifactTypes = useMemo(
    () => [...new Set(artifacts.map((a) => a.type))].sort(),
    [artifacts]
  );

  const visibleArtifacts = useMemo(
    () =>
      artifacts.filter(
        (a) =>
          (artifactPlaneFilter === 'all' || a.plane === artifactPlaneFilter) &&
          (artifactTypeFilter === 'all' || a.type === artifactTypeFilter)
      ),
    [artifacts, artifactPlaneFilter, artifactTypeFilter]
  );

  // MCP tool-invocation ledger (agent-runtime pattern): audit entries recorded by the
  // MCP host on every tools/call — replayable history with timing + results.
  const mcpInvocations = useMemo(
    () => audit.filter((entry) => entry.action === 'mcp.invoke').slice(0, 12),
    [audit]
  );

  /** Shared CSV download helper — builds, escapes, and clicks a blob link. */
  const downloadCsv = useCallback((rows: string[][], filename: string, label: string) => {
    const escape = (cell: string) =>
      cell.includes(',') || cell.includes('"') || cell.includes('\n')
        ? `"${cell.replace(/"/g, '""')}"`
        : cell;
    const csv = rows.map((row) => row.map(escape).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(label, { description: `${rows.length - 1} rows → ${filename}` });
  }, []);

  /** Export usage metering + artifact inventory as a CSV download. */
  const exportMetricsCsv = useCallback(() => {
    if (!usage) return;
    const rows: string[][] = [
      ['section', 'dimension', 'calls', 'tokens', 'cost_usd'],
      ...usage.byPlane.map((r) => ['by_plane', r.plane, String(r.calls), String(r.tokens), r.costUsd.toFixed(6)]),
      ...usage.byModel.map((r) => ['by_model', r.model, String(r.calls), String(r.tokens), r.costUsd.toFixed(6)]),
      ['artifacts', 'total', '', String(artifacts.length), ''],
      ...artifacts.reduce<string[][]>((acc, a) => {
        acc.push(['artifact', `${a.plane}/${a.type}`, '', String(a.sizeBytes), a.createdAt]);
        return acc;
      }, []),
    ];
    downloadCsv(rows, `makos-usage-${new Date().toISOString().slice(0, 10)}.csv`, 'Metrics exported');
  }, [usage, artifacts, downloadCsv]);

  /** Export the audit ledger — enterprise compliance artifact. */
  const exportAuditCsv = useCallback(() => {
    const rows: string[][] = [
      ['timestamp', 'plane', 'action', 'status', 'resource_type', 'resource_id', 'details'],
      ...audit.map((e) => [
        e.createdAt,
        e.plane,
        e.action,
        e.status,
        String(e.details?.resourceType ?? ''),
        String(e.details?.resourceId ?? ''),
        JSON.stringify(e.details).slice(0, 500),
      ]),
    ];
    downloadCsv(rows, `makos-audit-${new Date().toISOString().slice(0, 10)}.csv`, 'Audit ledger exported');
  }, [audit, downloadCsv]);

  /** Export per-plane EMA latency samples for offline SLO analysis. */
  const exportLatencyCsv = useCallback(() => {
    const rows: string[][] = [
      ['sample', 'core_ms', 'mercury_ms', 'venus_ms', 'mars_ms'],
      ...latencyHistory
        .filter((s) => Object.keys(s).length > 0)
        .map((s, i) => [
          String(i + 1),
          String(Math.round(s.core ?? 0)),
          String(Math.round(s.mercury ?? 0)),
          String(Math.round(s.venus ?? 0)),
          String(Math.round(s.mars ?? 0)),
        ]),
    ];
    downloadCsv(rows, `makos-latency-${new Date().toISOString().slice(0, 10)}.csv`, 'Latency history exported');
  }, [latencyHistory, downloadCsv]);

  const latencySamples = latencyHistory.filter((s) => Object.keys(s).length > 0);

  return (
    <div className="space-y-5">
      {/* ── Kernel stats ─────────────────────────────── */}
      <Section
        title="System Observatory"
        subtitle="Kernel telemetry across the whole organism — plane health, mesh traffic, MCP surface (live-invocable), usage metering."
        plane="core"
        actions={
          <button
            onClick={onRefreshHealth}
            className="rounded-lg border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground transition-colors hover:border-plane-core/40 hover:text-foreground"
          >
            refresh
          </button>
        }
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Uptime" value={formatDuration(health?.uptimeMs ?? 0)} plane="core" />
          <Stat label="LLM calls" value={health?.llmCalls ?? 0} plane="core" hint="metered" />
          <Stat label="Tokens" value={(health?.tokensUsed ?? 0).toLocaleString()} plane="core" />
          <Stat label="Events" value={health?.eventsProcessed ?? 0} plane="core" hint="kernel bus" />
          <Stat label="Threads" value={health?.activeThreads ?? 0} plane="core" />
        </div>

        {/* Plane health cards — with latency sparklines */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(health?.planes ?? []).map((plane) => (
            <motion.div
              key={plane.plane}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className={cn(
                'rounded-xl border px-3.5 py-3',
                plane.plane === 'mercury' && 'border-plane-mercury/25 bg-plane-mercury/5',
                plane.plane === 'venus' && 'border-plane-venus/25 bg-plane-venus/5',
                plane.plane === 'mars' && 'border-plane-mars/25 bg-plane-mars/5',
                plane.plane === 'core' && 'border-plane-core/25 bg-plane-core/5'
              )}
            >
              <div className="flex items-center gap-2">
                <PlaneBadge plane={plane.plane} size="sm" />
                <span
                  className={cn(
                    'ml-auto rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase',
                    plane.healthy && !plane.circuitOpen ? 'bg-plane-venus/15 text-plane-venus' : 'bg-destructive/15 text-destructive'
                  )}
                >
                  {plane.circuitOpen ? 'breaker open' : plane.healthy ? 'healthy' : 'degraded'}
                </span>
              </div>
              <div className="mt-2 flex items-end justify-between gap-2">
                <div className="grid grid-cols-3 gap-1 font-mono text-[10px] text-muted-foreground">
                  <span title="EMA latency">{Math.round(plane.latencyEmaMs)}ms</span>
                  <span title="total calls">{plane.totalCalls} calls</span>
                  <span title="total errors">{plane.totalErrors} err</span>
                </div>
                <Sparkline
                  values={latencySamples.map((s) => s[plane.plane] ?? 0)}
                  className={cn(
                    plane.plane === 'mercury' && 'text-plane-mercury',
                    plane.plane === 'venus' && 'text-plane-venus',
                    plane.plane === 'mars' && 'text-plane-mars',
                    plane.plane === 'core' && 'text-plane-core'
                  )}
                />
              </div>
              {plane.lastError && (
                <div className="mt-1.5 truncate text-[10px] text-destructive" title={plane.lastError}>
                  {plane.lastError}
                </div>
              )}
            </motion.div>
          ))}
        </div>
      </Section>

      {/* ── Latency history chart ────────────────────── */}
      {latencySamples.length >= 2 && (
        <Section
          title="Plane latency history"
          subtitle={`EMA latency (ms) over the last ${latencySamples.length} kernel observations — sampled on each health refresh.`}
          plane="core"
          actions={(
            <Button
              size="sm"
              variant="outline"
              onClick={exportLatencyCsv}
              className="h-7 gap-1.5 border-border/60 px-2.5 text-[10px] text-muted-foreground transition-colors hover:border-plane-mars/50 hover:text-plane-mars"
              title="Download per-plane latency samples as CSV"
            >
              <Download className="h-3 w-3" /> latency CSV
            </Button>
          )}
        >
          <LatencyHistoryChart samples={latencySamples} />
        </Section>
      )}

      {/* ── The mesh map ─────────────────────────────── */}
      <Section
        title="The Mesh"
        subtitle="Six bidirectional edges — the cross-plane weave that makes MAKOS one organism, not four services."
        plane="core"
      >
        <MeshMap edges={health?.meshEdges ?? []} />
      </Section>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* ── MCP registry w/ invocation ──────────────── */}
        <Section
          title="MCP Host"
          subtitle="MAKOS exposes its capabilities via JSON-RPC 2.0 — external agents can drive the organism. Run any tool right here."
          plane="core"
          actions={<Mono>POST /api/makos/mcp</Mono>}
        >
          <McpRegistry tools={health?.mcpTools ?? []} onInvoked={() => void refresh()} />
          <McpInvocationLog entries={mcpInvocations} />
        </Section>

        {/* ── Usage metering ──────────────────────────── */}
        <Section
          title="Usage metering"
          subtitle="Token consumption per plane and model — the SaaS billing ledger."
          plane="core"
          actions={
            usage ? (
              <button
                onClick={exportMetricsCsv}
                className="flex items-center gap-1.5 rounded-lg border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground transition-colors hover:border-plane-venus/40 hover:text-plane-venus"
                title="Download usage + artifact inventory as CSV"
              >
                <Download className="h-3 w-3" /> export CSV
              </button>
            ) : undefined
          }
        >
          {usage ? (
            <div className="space-y-4">
              <div>
                <div className="mb-2 text-[10px] uppercase tracking-widest text-muted-foreground">By plane</div>
                <div className="space-y-2">
                  {usage.byPlane.map((row) => (
                    <div key={row.plane} className="flex items-center gap-2">
                      <PlaneBadge plane={row.plane} size="sm" />
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--mk-overlay)]">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${Math.min(100, (row.tokens / Math.max(1, Math.max(...usage.byPlane.map((p) => p.tokens)))) * 100)}%` }}
                          transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
                          className={cn(
                            'h-full rounded-full',
                            row.plane === 'mercury' && 'bg-plane-mercury',
                            row.plane === 'venus' && 'bg-plane-venus',
                            row.plane === 'mars' && 'bg-plane-mars',
                            row.plane === 'core' && 'bg-plane-core'
                          )}
                        />
                      </div>
                      <span className="w-24 shrink-0 text-right font-mono text-[10px] text-muted-foreground">
                        {row.tokens.toLocaleString()} tok
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 text-[10px] uppercase tracking-widest text-muted-foreground">By model</div>
                <div className="space-y-1">
                  {usage.byModel.map((row) => (
                    <div key={row.model} className="flex items-center gap-2 rounded-lg border border-border/50 px-3 py-1.5 text-[11px]">
                      <Zap className="h-3 w-3 text-plane-mercury" />
                      <span className="font-mono">{row.model}</span>
                      <span className="ml-auto text-muted-foreground">{row.calls} calls</span>
                      <span className="font-mono text-muted-foreground">{row.tokens.toLocaleString()} tok</span>
                      <span className="font-mono text-plane-venus">${row.costUsd.toFixed(4)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <EmptyState glyph="◈" title="No usage yet" hint="Metering starts with the first LLM call." />
          )}
        </Section>
      </div>

      {/* ── Artifact gallery ─────────────────────────── */}
      <Section
        title="Artifact gallery"
        subtitle="Everything the organism created — charts, datasets, reports, sites — from every plane."
        plane="core"
        actions={
          artifacts.length > 0 ? (
            <span className="text-[10px] text-muted-foreground">
              {visibleArtifacts.length}/{artifacts.length} shown
            </span>
          ) : undefined
        }
      >
        {artifacts.length === 0 ? (
          <EmptyState glyph="◎" title="No artifacts yet" hint="Ask the Command Center to analyze data or generate documents." />
        ) : (
          <>
            {/* Plane filter chips */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-[var(--mk-input-soft)] p-0.5">
                {(['all', 'mercury', 'venus', 'mars', 'core'] as const).map((plane) => {
                  const count = plane === 'all' ? artifacts.length : artifacts.filter((a) => a.plane === plane).length;
                  if (plane !== 'all' && count === 0) return null;
                  return (
                    <button
                      key={plane}
                      onClick={() => setArtifactPlaneFilter(plane)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-[10px] font-medium capitalize transition-all',
                        artifactPlaneFilter === plane
                          ? plane === 'all'
                            ? 'bg-accent/70 text-foreground'
                            : plane === 'mercury'
                              ? 'bg-plane-mercury/15 text-plane-mercury'
                              : plane === 'venus'
                                ? 'bg-plane-venus/15 text-plane-venus'
                                : plane === 'mars'
                                  ? 'bg-plane-mars/15 text-plane-mars'
                                  : 'bg-plane-core/15 text-plane-core'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                      aria-pressed={artifactPlaneFilter === plane}
                    >
                      {plane === 'all' ? 'All' : plane} {count > 0 && <span className="opacity-60">{count}</span>}
                    </button>
                  );
                })}
              </div>
              {artifactTypes.length > 1 && (
                <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-[var(--mk-input-soft)] p-0.5">
                  <button
                    onClick={() => setArtifactTypeFilter('all')}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[10px] font-medium transition-all',
                      artifactTypeFilter === 'all' ? 'bg-accent/70 text-foreground' : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    any type
                  </button>
                  {artifactTypes.map((type) => (
                    <button
                      key={type}
                      onClick={() => setArtifactTypeFilter(type)}
                      className={cn(
                        'rounded-md px-2.5 py-1 font-mono text-[10px] transition-all',
                        artifactTypeFilter === type ? 'bg-accent/70 text-foreground' : 'text-muted-foreground hover:text-foreground'
                      )}
                      aria-pressed={artifactTypeFilter === type}
                    >
                      {type}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {visibleArtifacts.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-8 text-xs text-muted-foreground">
                <GalleryHorizontal className="h-3.5 w-3.5" />
                No artifacts match the current filter.
              </div>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {visibleArtifacts.map((artifact, i) => (
                  <motion.button
                    key={artifact.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(i * 0.03, 0.4) }}
                    onClick={() => setSelectedArtifact(selectedArtifact?.id === artifact.id ? null : artifact)}
                    className={cn(
                      'rounded-xl border px-3 py-2.5 text-left transition-all hover:-translate-y-0.5',
                      selectedArtifact?.id === artifact.id && 'ring-1 ring-plane-core/40',
                      artifact.plane === 'mercury' && 'border-plane-mercury/25 bg-plane-mercury/5 hover:plane-glow-mercury',
                      artifact.plane === 'venus' && 'border-plane-venus/25 bg-plane-venus/5 hover:plane-glow-venus',
                      artifact.plane === 'mars' && 'border-plane-mars/25 bg-plane-mars/5 hover:plane-glow-mars',
                      artifact.plane === 'core' && 'border-plane-core/25 bg-plane-core/5 hover:plane-glow-core'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <GalleryHorizontal className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate text-xs font-medium">{artifact.title}</span>
                      <PlaneBadge plane={artifact.plane} size="sm" className="ml-auto shrink-0" />
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                      <span className="rounded bg-accent/50 px-1.5 py-0.5">{artifact.type}</span>
                      <span>{formatBytes(artifact.sizeBytes)}</span>
                      <span className="ml-auto">{timeAgo(artifact.createdAt)}</span>
                    </div>
                  </motion.button>
                ))}
              </div>
            )}
          </>
        )}
        {selectedArtifact && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="mt-4 overflow-hidden">
            {selectedArtifact.type === 'chart' ? (
              <div className="makos-panel-inset p-4">
                <ChartRenderer spec={selectedArtifact.spec as unknown as ChartSpecView} />
              </div>
            ) : (
              <pre className="makos-scroll max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-border/60 bg-[var(--mk-input)] p-3 font-mono text-[11px]">
                {selectedArtifact.content.slice(0, 8000)}
              </pre>
            )}
          </motion.div>
        )}
      </Section>

      {/* ── API key management (per-plane service accounts) ─────────── */}
      <Section
        title="API keys"
        subtitle="Per-plane service accounts — anything from a Mercury data scraper to a Mars automation agent. Keys are SHA-256 hashed at rest; the plaintext is shown ONCE on creation."
        plane="core"
        actions={
          <span className="text-[10px] text-muted-foreground">
            {apiKeys.length} key{apiKeys.length === 1 ? '' : 's'} · {apiKeys.filter((k) => !k.revoked).length} active
          </span>
        }
      >
        {/* ── Freshly-minted key reveal banner ─────────────────────────── */}
        {freshlyMintedKey && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="makos-hud makos-fresh-key mb-4 rounded-xl border border-plane-venus/50 bg-plane-venus/5 p-3"
          >
            <div className="mb-2 flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 text-plane-venus" />
              <span className="makos-fresh-underline text-[11px] font-semibold tracking-wide">
                {freshlyMintedKey.name} — copy the plaintext now
              </span>
              <span className="ml-auto rounded-full bg-plane-venus/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-plane-venus">
                shown once
              </span>
              <button
                onClick={() => setFreshlyMintedKey(null)}
                className="rounded-md border border-border/60 px-1.5 py-0.5 text-[9px] text-muted-foreground transition-colors hover:text-foreground"
                aria-label="Dismiss freshly minted key banner"
              >
                dismiss
              </button>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-[var(--mk-input)] px-2.5 py-1.5">
              <code className="makos-scroll flex-1 truncate font-mono text-[11px] text-plane-venus">
                {freshlyMintedKey.plaintext}
              </code>
              <button
                onClick={() => copyToClipboard(freshlyMintedKey.plaintext, 'API key plaintext')}
                className="flex shrink-0 items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[9px] text-muted-foreground transition-colors hover:border-plane-venus/50 hover:text-plane-venus"
                title="Copy plaintext to clipboard"
              >
                <Copy className="h-2.5 w-2.5" /> copy
              </button>
            </div>
            {/* Ready-to-run curl example — makes the Bearer surface tangible */}
            <div className="makos-curl-example mt-2 rounded-lg border border-border/60 bg-[var(--mk-input)] px-2.5 py-2">
              <div className="mb-1 flex items-center gap-1.5">
                <Terminal className="h-2.5 w-2.5 text-plane-core" />
                <span className="text-[9px] font-medium uppercase tracking-wider text-muted-foreground">
                  first call — copy & run
                </span>
                <span className="ml-auto rounded bg-plane-core/10 px-1.5 py-0.5 font-mono text-[8px] text-plane-core">
                  {freshlyMintedKey.scopes[0] ?? 'any'}
                </span>
                <button
                  onClick={() => copyToClipboard(buildCurlExample(freshlyMintedKey.plaintext, freshlyMintedKey.scopes), 'curl example')}
                  className="flex items-center gap-1 rounded-md border border-border/60 px-1.5 py-0.5 text-[9px] text-muted-foreground transition-colors hover:border-plane-core/50 hover:text-plane-core"
                  title="Copy the curl command"
                >
                  <Copy className="h-2.5 w-2.5" /> copy
                </button>
              </div>
              <pre className="makos-scroll overflow-x-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-relaxed text-foreground/80">
                {buildCurlExample(freshlyMintedKey.plaintext, freshlyMintedKey.scopes)}
              </pre>
            </div>
            <p className="mt-1.5 text-[9px] leading-relaxed text-muted-foreground">
              Treat this like a password — store it in a secrets manager. After dismissal, the key is unrecoverable.
              Every <span className="font-mono text-plane-core">/api/makos/*</span> route accepts this Bearer token; scopes gate plane access.
            </p>
          </motion.div>
        )}

        {/* ── Create new key form ─────────────────────────────────────── */}
        <div className="mb-4 rounded-xl border border-border/60 bg-[var(--mk-sunken)] p-3">
          <div className="mb-2 flex items-center gap-2">
            <Plus className="h-3 w-3 text-plane-core" />
            <span className="text-[11px] font-semibold tracking-wide">Mint a new key</span>
            <span className="ml-auto text-[9px] text-muted-foreground">
              {newKeyScopes.length} scope{newKeyScopes.length === 1 ? '' : 's'} selected
            </span>
          </div>
          <input
            type="text"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="e.g. Mercury nightly data scraper"
            className="mb-2 w-full rounded-md border border-border/70 bg-[var(--mk-input)] px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-plane-core/50"
          />
          <div className="mb-2 flex flex-wrap gap-1">
            {AVAILABLE_KEY_SCOPES.map((scope) => {
              const on = newKeyScopes.includes(scope.id);
              return (
                <button
                  key={scope.id}
                  onClick={() => toggleScope(scope.id)}
                  title={`${scope.hint} · ${scope.plane} plane`}
                  className={cn(
                    'makos-scope-toggle makos-scope-chip rounded-md border px-2 py-0.5 font-mono text-[9px] transition-all',
                    on
                      ? scope.plane === 'mercury'
                        ? 'border-plane-mercury/50 bg-plane-mercury/15 text-plane-mercury'
                        : scope.plane === 'venus'
                          ? 'border-plane-venus/50 bg-plane-venus/15 text-plane-venus'
                          : scope.plane === 'mars'
                            ? 'border-plane-mars/50 bg-plane-mars/15 text-plane-mars'
                            : 'border-plane-core/50 bg-plane-core/15 text-plane-core'
                      : 'border-border/60 text-muted-foreground hover:text-foreground'
                  )}
                  aria-pressed={on}
                >
                  {on && '✓ '}{scope.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => void createKey()}
              disabled={keyCreating || !newKeyName.trim()}
              className="gap-1.5 text-[11px]"
            >
              {keyCreating ? <Loader2 className="h-3 w-3 animate-spin" /> : <KeyRound className="h-3 w-3" />}
              Mint key
            </Button>
            <span className="text-[9px] text-muted-foreground">
              SHA-256 hashed at rest · plaintext returned once · revocable
            </span>
          </div>
        </div>

        {/* ── Existing keys list ──────────────────────────────────────── */}
        {apiKeys.length === 0 ? (
          <EmptyState glyph="🗝" title="No API keys yet" hint="Mint one above to grant external agents scoped access to MAKOS planes." />
        ) : (
          <div className="space-y-1.5">
            {apiKeys.map((key) => {
              const revealed = revealKeyId === key.id;
              const maskedKey = `${key.prefix}…${'•'.repeat(20)}`;
              return (
                <div
                  key={key.id}
                  className={cn(
                    'rounded-lg border px-3 py-2 transition-colors',
                    key.revoked
                      ? 'border-destructive/40 bg-destructive/5 opacity-70'
                      : 'border-border/50 hover:border-plane-core/30'
                  )}
                >
                  <div className="flex items-center gap-2">
                    <KeyRound className={cn('h-3 w-3 shrink-0', key.revoked ? 'text-destructive' : 'text-plane-core')} />
                    <span className="truncate text-xs font-medium text-foreground">{key.name}</span>
                    {key.revoked && (
                      <span className="shrink-0 rounded-full bg-destructive/15 px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-wider text-destructive">
                        revoked
                      </span>
                    )}
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
                      {timeAgo(key.createdAt)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <button
                      onClick={() => setRevealKeyId(revealed ? null : key.id)}
                      className="flex items-center gap-1 rounded-md border border-border/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:text-foreground"
                      title={revealed ? 'Hide key prefix' : 'Show full key prefix'}
                      aria-label={revealed ? 'Hide key prefix' : 'Show full key prefix'}
                    >
                      {revealed ? <EyeOff className="h-2.5 w-2.5" /> : <Eye className="h-2.5 w-2.5" />}
                      {revealed ? `${key.prefix}…` : maskedKey}
                    </button>
                    <button
                      onClick={() => copyToClipboard(`${key.prefix}…`, 'Key prefix')}
                      className="flex items-center gap-1 rounded-md border border-border/50 px-1.5 py-0.5 text-[9px] text-muted-foreground transition-colors hover:text-foreground"
                      title="Copy key prefix"
                    >
                      <Copy className="h-2.5 w-2.5" />
                    </button>
                    <span className="ml-auto shrink-0 text-[9px] text-muted-foreground">
                      {key.lastUsedAt ? `last used ${timeAgo(key.lastUsedAt)}` : 'never used'}
                    </span>
                  </div>
                  {/* Scope chips */}
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {key.scopes.map((scope) => (
                      <span
                        key={scope}
                        className={cn(
                          'rounded px-1.5 py-0.5 font-mono text-[9px]',
                          scope.startsWith('chat:') || scope.startsWith('admin:') || scope.startsWith('mcp:') ? 'bg-plane-core/10 text-plane-core' :
                          scope.startsWith('data:') || scope.startsWith('workflows:') ? 'bg-plane-mercury/10 text-plane-mercury' :
                          scope.startsWith('knowledge:') ? 'bg-plane-venus/10 text-plane-venus' :
                          scope.startsWith('action:') ? 'bg-plane-mars/10 text-plane-mars' :
                          'bg-accent/40 text-muted-foreground'
                        )}
                        title={AVAILABLE_KEY_SCOPES.find((s) => s.id === scope)?.hint}
                      >
                        {scope}
                      </span>
                    ))}
                  </div>
                  {!key.revoked && (
                    <div className="mt-2 flex items-center justify-end">
                      <button
                        onClick={() => void revokeKey(key.id, key.name)}
                        className="makos-revoke-hover flex items-center gap-1 rounded-md border border-border/50 px-2 py-0.5 text-[9px] text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive"
                        title="Revoke this key (cannot be undone)"
                      >
                        <X className="h-2.5 w-2.5" /> Revoke
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* ── Live events + audit ──────────────────────── */}
      <div className="grid gap-5 xl:grid-cols-2">
        <Section title="Kernel event bus" subtitle="The living ring buffer — every event the organism emits." plane="core">
          <div className="makos-scroll max-h-72 space-y-1 overflow-y-auto pr-1 font-mono text-[10px]">
            {events.length === 0 ? (
              <EmptyState glyph="✺" title="Bus idle" />
            ) : (
              [...events].reverse().slice(0, 40).map((event) => (
                <div key={event.id} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-accent/30">
                  <span
                    className={cn(
                      'shrink-0 rounded px-1.5 py-0.5',
                      event.name.includes('error') || event.name.includes('fail') ? 'bg-destructive/10 text-destructive' :
                      event.name.startsWith('llm') ? 'bg-plane-core/10 text-plane-core' :
                      event.name.startsWith('workflow') ? 'bg-plane-mercury/10 text-plane-mercury' :
                      'bg-plane-venus/10 text-plane-venus'
                    )}
                  >
                    {event.name}
                  </span>
                  {event.plane && <span className="text-muted-foreground">{event.plane}</span>}
                  <span className="truncate text-muted-foreground/70">{JSON.stringify(event.payload).slice(0, 70)}</span>
                  <span className="ml-auto shrink-0 text-muted-foreground/50">{timeAgo(event.at)}</span>
                </div>
              ))
            )}
          </div>
        </Section>

        <Section
          title="Audit trail"
          subtitle="Enterprise ledger — security-relevant events across planes."
          plane="core"
          actions={(
            <Button
              size="sm"
              variant="outline"
              onClick={exportAuditCsv}
              disabled={audit.length === 0}
              className="h-7 gap-1.5 border-border/60 px-2.5 text-[10px] text-muted-foreground transition-colors hover:border-plane-venus/50 hover:text-plane-venus"
              title="Download the audit ledger as CSV (compliance export)"
            >
              <Download className="h-3 w-3" /> audit CSV
            </Button>
          )}
        >
          <div className="makos-scroll max-h-72 space-y-1 overflow-y-auto pr-1">
            {audit.length === 0 ? (
              <EmptyState glyph="📜" title="No audit entries yet" />
            ) : (
              audit.map((entry) => (
                <div key={entry.id} className="flex items-center gap-2 rounded-lg border border-border/40 px-2.5 py-1.5 text-[10px]">
                  <ScrollText className="h-3 w-3 shrink-0 text-muted-foreground" />
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 font-mono',
                      entry.status === 'ok' ? 'bg-plane-venus/10 text-plane-venus' : 'bg-destructive/10 text-destructive'
                    )}
                  >
                    {entry.action}
                  </span>
                  <PlaneBadge plane={entry.plane} size="sm" />
                  <span className="ml-auto shrink-0 text-muted-foreground">{timeAgo(entry.createdAt)}</span>
                </div>
              ))
            )}
          </div>
        </Section>
      </div>

      {/* ── Cross-plane hippocampus — MemoryEntry introspection ──────────── */}
      <Section
        title="Cross-plane memory"
        subtitle="The unified hippocampus — every plane's salient outputs live here as recallable memories. Filter, inspect, boost importance, or prune stale entries."
        plane="core"
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 border-border/60 px-2.5 text-[10px] text-muted-foreground transition-colors hover:border-plane-core/40 hover:text-plane-core"
              onClick={() => void refreshMemories()}
              disabled={memoryLoading}
              title="Re-run the query with current filters"
            >
              {memoryLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />} refresh
            </Button>
            <span className="makos-tabular text-[10px] text-muted-foreground">
              {memoryTotal} total · {memories.length} shown
            </span>
          </div>
        }
      >
        {/* Plane pressure strip + per-type breakdown */}
        <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          {(['core', 'mercury', 'venus', 'mars'] as const).map((plane) => {
            const count = memoryByPlane.find((b) => b.plane === plane)?.count ?? 0;
            const pct = memoryTotal > 0 ? (count / memoryTotal) * 100 : 0;
            const glyph = PLANE_GLYPHS[plane] ?? '◉';
            return (
              <div
                key={plane}
                className={cn(
                  'makos-memory-pressure relative overflow-hidden rounded-lg border px-3 py-2',
                  'border-border/60 bg-[var(--mk-input-soft)]'
                )}
              >
                <div className="flex items-center gap-1.5 text-[10px]">
                  <span className={cn(
                    'text-base leading-none',
                    plane === 'core' && 'text-plane-core',
                    plane === 'mercury' && 'text-plane-mercury',
                    plane === 'venus' && 'text-plane-venus',
                    plane === 'mars' && 'text-plane-mars'
                  )}>{glyph}</span>
                  <span className="uppercase tracking-widest text-muted-foreground">{plane}</span>
                </div>
                <div className="makos-tabular mt-1 font-mono text-lg text-foreground">{count}</div>
                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-border/40">
                  <div
                    className={cn(
                      'h-full transition-all duration-500',
                      plane === 'core' && 'bg-plane-core',
                      plane === 'mercury' && 'bg-plane-mercury',
                      plane === 'venus' && 'bg-plane-venus',
                      plane === 'mars' && 'bg-plane-mars'
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Filter row */}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Filter className="h-3 w-3 text-muted-foreground" />
          {/* Plane chips */}
          <div className="flex items-center gap-1 rounded-md border border-border/60 bg-[var(--mk-input-soft)] p-0.5">
            <button
              onClick={() => setMemoryPlaneFilter('all')}
              className={cn(
                'rounded px-2 py-0.5 text-[10px] transition-colors',
                memoryPlaneFilter === 'all' ? 'bg-plane-core/15 text-plane-core' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              all planes
            </button>
            {(['core', 'mercury', 'venus', 'mars'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setMemoryPlaneFilter(p)}
                className={cn(
                  'rounded px-2 py-0.5 text-[10px] transition-colors',
                  memoryPlaneFilter === p
                    ? 'bg-plane-core/15 text-plane-core'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {PLANE_GLYPHS[p]} {p}
              </button>
            ))}
          </div>
          {/* Type chips */}
          {memoryByType.length > 0 && (
            <div className="flex items-center gap-1 rounded-md border border-border/60 bg-[var(--mk-input-soft)] p-0.5">
              <button
                onClick={() => setMemoryTypeFilter('all')}
                className={cn(
                  'rounded px-2 py-0.5 text-[10px] transition-colors',
                  memoryTypeFilter === 'all' ? 'bg-plane-venus/15 text-plane-venus' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                all types
              </button>
              {memoryByType.map((t) => (
                <button
                  key={t.entryType}
                  onClick={() => setMemoryTypeFilter(t.entryType)}
                  className={cn(
                    'rounded px-2 py-0.5 text-[10px] transition-colors',
                    memoryTypeFilter === t.entryType
                      ? 'bg-plane-venus/15 text-plane-venus'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {t.entryType} ({t.count})
                </button>
              ))}
            </div>
          )}
          {/* Importance filter */}
          <div className="flex items-center gap-1.5 rounded-md border border-border/60 bg-[var(--mk-input-soft)] px-2 py-1">
            <Sparkles className="h-2.5 w-2.5 text-plane-venus" />
            <span className="text-[10px] text-muted-foreground">min importance</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={memoryMinImportance}
              onChange={(e) => setMemoryMinImportance(Number(e.target.value))}
              className="makos-memory-slider h-1 w-24 cursor-pointer appearance-none rounded-full bg-border/60"
            />
            <span className="makos-tabular w-8 text-right font-mono text-[10px] text-plane-venus">
              {(memoryMinImportance * 100).toFixed(0)}%
            </span>
          </div>
          {/* Query input */}
          <Input
            value={memoryQuery}
            onChange={(e) => setMemoryQuery(e.target.value)}
            placeholder="filter content…"
            className="h-7 w-44 border-border/60 bg-[var(--mk-input-soft)] text-[11px]"
          />
        </div>

        {/* Memory list */}
        {memoryLoading ? (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-6 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading hippocampus…
          </div>
        ) : memories.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-8 text-xs text-muted-foreground">
            <Brain className="h-3.5 w-3.5" /> No memories match the current filters.
          </div>
        ) : (
          <div className="makos-scroll max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
            <AnimatePresence mode="popLayout">
              {memories.map((m, i) => {
                const isBoosting = memoryBoostId === m.id;
                const planeColor =
                  m.plane === 'core' ? 'text-plane-core' :
                  m.plane === 'mercury' ? 'text-plane-mercury' :
                  m.plane === 'venus' ? 'text-plane-venus' :
                  m.plane === 'mars' ? 'text-plane-mars' : 'text-muted-foreground';
                return (
                  <motion.div
                    key={m.id}
                    layout
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.97 }}
                    transition={{ duration: 0.18, delay: Math.min(i * 0.015, 0.18) }}
                    className="group relative flex flex-col gap-1.5 rounded-lg border border-border/50 bg-[var(--mk-sunken)] px-3 py-2.5 hover:border-border/80"
                  >
                    {/* Importance ribbon */}
                    <div className="absolute left-0 top-0 h-full w-1 rounded-l-lg" style={{
                      background:
                        m.importance > 0.7 ? 'var(--plane-core)' :
                        m.importance > 0.4 ? 'var(--plane-mercury)' : 'var(--muted)',
                      opacity: m.importance,
                    }} />
                    <div className="flex items-center gap-2 pl-1.5">
                      <span className={cn('font-mono text-[10px] uppercase tracking-widest', planeColor)}>
                        {PLANE_GLYPHS[m.plane] ?? '◉'} {m.plane}
                      </span>
                      <span className="rounded bg-muted/30 px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                        {m.entryType}
                      </span>
                      <span className="ml-auto text-[9px] text-muted-foreground" title={m.createdAt}>
                        {timeAgo(m.createdAt)}
                      </span>
                    </div>
                    <p className="line-clamp-3 pl-1.5 text-[11px] leading-relaxed text-foreground/80">
                      {m.content}
                    </p>
                    <div className="flex items-center gap-1.5 pl-1.5">
                      <span className="text-[9px] text-muted-foreground">
                        {m.contentLength.toLocaleString()} chars · importance
                      </span>
                      <div className="h-1 w-16 overflow-hidden rounded-full bg-border/40">
                        <div
                          className={cn(
                            'h-full transition-all',
                            m.importance > 0.7 ? 'bg-plane-core' :
                            m.importance > 0.4 ? 'bg-plane-mercury' : 'bg-muted-foreground'
                          )}
                          style={{ width: `${m.importance * 100}%` }}
                        />
                      </div>
                      <span className="makos-tabular font-mono text-[9px] text-muted-foreground">
                        {(m.importance * 100).toFixed(0)}%
                      </span>
                      <div className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                        {onRecallMemory && (
                          <button
                            onClick={() => onRecallMemory(m.content, m.plane, m.entryType)}
                            className="rounded p-1 text-muted-foreground transition-colors hover:bg-plane-venus/10 hover:text-plane-venus"
                            title="Recall this memory into the Command Center composer"
                          >
                            <MessageSquarePlus className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setMemoryBoostId(isBoosting ? null : m.id);
                            setMemoryBoostValue(m.importance);
                          }}
                          className="rounded p-1 text-muted-foreground transition-colors hover:bg-plane-core/10 hover:text-plane-core"
                          title="Boost or set importance"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => void deleteMemory(m.id)}
                          className="rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                          title="Delete this memory"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    {isBoosting && (
                      <div className="mt-1 flex items-center gap-2 rounded-md border border-plane-core/30 bg-plane-core/[0.06] px-2.5 py-2">
                        <Sparkles className="h-3 w-3 shrink-0 text-plane-core" />
                        <Slider
                          value={[memoryBoostValue]}
                          min={0}
                          max={1}
                          step={0.05}
                          onValueChange={(vals) => setMemoryBoostValue(vals[0] ?? 0.5)}
                          className="flex-1"
                        />
                        <span className="makos-tabular w-9 text-right font-mono text-[10px] text-plane-core">
                          {(memoryBoostValue * 100).toFixed(0)}%
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 gap-1 border-plane-core/40 px-2 text-[10px] text-plane-core hover:bg-plane-core/10"
                          onClick={() => void boostMemory(m.id, memoryBoostValue)}
                        >
                          <ArrowDown className="h-2.5 w-2.5" /> set
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => setMemoryBoostId(null)}
                        >
                          <X className="h-2.5 w-2.5" />
                        </Button>
                      </div>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
        <div className="mt-3 flex items-center gap-2 text-[10px] text-muted-foreground">
          <Brain className="h-3 w-3 text-plane-core" />
          Memories are written by every plane's salient outputs — SQL results, chunk citations, screenshots, action records, plans. They feed recall for future turns.
        </div>
      </Section>
    </div>
  );
}

// ── MCP registry with live invocation ───────────────────────────────────────

function McpRegistry({ tools, onInvoked }: { tools: McpToolView[]; onInvoked?: () => void }) {
  const [openTool, setOpenTool] = useState<string | null>(null);
  const [args, setArgs] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ tool: string; ok: boolean; payload: unknown; durationMs: number } | null>(null);
  const [invoking, setInvoking] = useState(false);
  const [sources, setSources] = useState<SourceView[] | null>(null);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);

  const open = useCallback((tool: McpToolView) => {
    if (openTool === tool.name) {
      setOpenTool(null);
      return;
    }
    setOpenTool(tool.name);
    setResult(null);
    const initial: Record<string, string> = {};
    Object.entries(tool.inputSchema.properties ?? {}).forEach(([key, prop]) => {
      initial[key] = prop.type === 'number' ? '4' : '';
    });
    setArgs(initial);
    // Mercury tools need a sourceId — lazily fetch the registry for a select.
    if (tool.inputSchema.properties?.sourceId && !sourcesLoaded) {
      void makos.sources().then((list) => {
        setSources(list);
        setSourcesLoaded(true);
        setArgs((prev) => (prev.sourceId === '' && list[0] ? { ...prev, sourceId: list[0].id } : prev));
      }).catch(() => setSources([]));
    }
  }, [openTool, sourcesLoaded]);

  const invoke = useCallback(async (tool: McpToolView) => {
    setInvoking(true);
    setResult(null);
    const started = performance.now();
    try {
      // Coerce values per schema types.
      const payload: Record<string, unknown> = {};
      Object.entries(tool.inputSchema.properties ?? {}).forEach(([key, prop]) => {
        const raw = args[key] ?? '';
        if (raw === '') return;
        payload[key] = prop.type === 'number' ? Number(raw) : raw;
      });
      const missing = (tool.inputSchema.required ?? []).filter((r) => payload[r] === undefined || payload[r] === '');
      if (missing.length > 0) {
        toast.error('Missing arguments', { description: `Required: ${missing.join(', ')}` });
        setInvoking(false);
        return;
      }
      const data = await makos.invokeMcpTool(tool.name, payload);
      setResult({ tool: tool.name, ok: true, payload: data, durationMs: Math.round(performance.now() - started) });
      toast.success(`${tool.name} responded`, { description: `${Math.round(performance.now() - started)}ms via JSON-RPC` });
      onInvoked?.();
    } catch (err) {
      const durationMs = Math.round(performance.now() - started);
      setResult({ tool: tool.name, ok: false, payload: err instanceof Error ? err.message : 'Invocation failed', durationMs });
      toast.error('MCP invocation failed', { description: err instanceof Error ? err.message : 'Unknown error' });
      onInvoked?.();
    } finally {
      setInvoking(false);
    }
  }, [args, onInvoked]);

  return (
    <div>
      <div className="makos-scroll max-h-[26rem] space-y-1.5 overflow-y-auto pr-1">
        {tools.map((tool, i) => {
          const isOpen = openTool === tool.name;
          return (
            <motion.div
              key={tool.name}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: Math.min(i * 0.03, 0.3) }}
              className={cn(
                'rounded-lg border px-3 py-2 transition-colors',
                isOpen ? 'border-plane-core/40 bg-plane-core/5' : 'border-border/50'
              )}
            >
              <div className="flex items-center gap-2">
                <Wrench className="h-3 w-3 shrink-0 text-plane-core" />
                <span className="font-mono text-[11px] text-foreground">{tool.name}</span>
                <PlaneBadge plane={tool.plane} size="sm" className="ml-auto" />
                <button
                  onClick={() => open(tool)}
                  className={cn(
                    'flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[9px] font-medium transition-all',
                    isOpen
                      ? 'border-plane-core/50 text-plane-core'
                      : 'border-border/60 text-muted-foreground hover:border-plane-core/40 hover:text-plane-core'
                  )}
                  aria-expanded={isOpen}
                >
                  <Play className="h-2.5 w-2.5" /> run
                </button>
              </div>
              <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{tool.description}</p>

              {isOpen && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="overflow-hidden">
                  <div className="mt-2.5 space-y-2 border-t border-border/40 pt-2.5">
                    {Object.entries(tool.inputSchema.properties ?? {}).length === 0 && (
                      <div className="text-[10px] text-muted-foreground">No arguments — invoke directly.</div>
                    )}
                    {Object.entries(tool.inputSchema.properties ?? {}).map(([key, prop]) => {
                      const required = tool.inputSchema.required?.includes(key);
                      const isSource = key === 'sourceId';
                      const long = (prop.description?.length ?? 0) > 48 || key === 'sql' || key === 'code' || key === 'content';
                      return (
                        <label key={key} className="block">
                          <span className="mb-1 flex items-center gap-1.5 text-[10px] font-mono text-muted-foreground">
                            {key}
                            {required && <span className="text-plane-mars">*</span>}
                            <span className="text-[9px] opacity-60">{prop.type}</span>
                          </span>
                          {isSource && sources && sources.length > 0 ? (
                            <select
                              className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-plane-core/50"
                              value={args[key] ?? ''}
                              onChange={(e) => setArgs((prev) => ({ ...prev, [key]: e.target.value }))}
                            >
                              <option value="">— pick a source —</option>
                              {sources.map((s) => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                              ))}
                            </select>
                          ) : long ? (
                            <textarea
                              rows={3}
                              className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[10px] text-foreground outline-none focus:border-plane-core/50"
                              placeholder={prop.description}
                              value={args[key] ?? ''}
                              onChange={(e) => setArgs((prev) => ({ ...prev, [key]: e.target.value }))}
                              spellCheck={false}
                            />
                          ) : (
                            <input
                              type={prop.type === 'number' ? 'number' : 'text'}
                              className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-plane-core/50"
                              placeholder={prop.description}
                              value={args[key] ?? ''}
                              onChange={(e) => setArgs((prev) => ({ ...prev, [key]: e.target.value }))}
                            />
                          )}
                        </label>
                      );
                    })}
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        size="sm"
                        className="h-7 gap-1.5 text-[10px]"
                        onClick={() => void invoke(tool)}
                        disabled={invoking}
                      >
                        {invoking ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                        tools/call
                      </Button>
                      <span className="font-mono text-[9px] text-muted-foreground">
                        POST /api/makos/mcp · {tool.name}
                      </span>
                    </div>
                    {result?.tool === tool.name && (
                      <div className="rounded-lg border border-border/60 bg-[var(--mk-input)] p-2.5">
                        <div className="mb-1.5 flex items-center gap-2 text-[9px]">
                          <span className={cn('rounded-full px-1.5 py-0.5 font-semibold uppercase', result.ok ? 'bg-plane-venus/15 text-plane-venus' : 'bg-destructive/15 text-destructive')}>
                            {result.ok ? 'ok' : 'error'}
                          </span>
                          <span className="font-mono text-muted-foreground">{result.durationMs}ms</span>
                          <button
                            className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:text-foreground"
                            onClick={() => {
                              void navigator.clipboard.writeText(JSON.stringify(result.payload, null, 2)).then(
                                () => toast.success('Result copied'),
                                () => toast.error('Clipboard unavailable')
                              );
                            }}
                          >
                            <Copy className="h-2.5 w-2.5" /> copy
                          </button>
                          <button
                            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:text-foreground"
                            onClick={() => setResult(null)}
                            aria-label="Clear result"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </div>
                        <pre className="makos-scroll max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-muted-foreground">
                          {(() => {
                            const text = typeof result.payload === 'string' ? result.payload : JSON.stringify(result.payload, null, 2);
                            return text.length > 4000 ? `${text.slice(0, 4000)}\n… truncated (${text.length} chars)` : text;
                          })()}
                        </pre>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </motion.div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {tools.length > 0 && (
          <span className="flex items-center gap-1.5 rounded-full border border-border/60 px-2 py-0.5 text-[9px] text-muted-foreground">
            <ChevronDown className="h-2.5 w-2.5" /> {tools.length} tools · schema-driven forms
          </span>
        )}
      </div>
    </div>
  );
}

// ── MCP invocation ledger (tool-usage pattern) ────────────────────────

function McpInvocationLog({ entries }: { entries: Array<{ id: string; plane: string; action: string; status: string; details: Record<string, unknown>; createdAt: string }> }) {
  return (
    <div className="mt-4 border-t border-border/40 pt-3">
      <div className="mb-2 flex items-center gap-2">
        <History className="h-3 w-3 text-plane-core" />
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Invocation history
        </span>
        <span className="ml-auto font-mono text-[9px] text-muted-foreground/60">
          {entries.length > 0 ? `${entries.length} recent` : 'ledger empty'}
        </span>
      </div>
      {entries.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/50 px-3 py-2.5 text-[10px] leading-relaxed text-muted-foreground">
          No MCP tool has been invoked yet — run one above or connect Claude Desktop / any MCP client to
          <Mono className="mx-1">POST /api/makos/mcp</Mono>and every call will land here with timing and results.
        </p>
      ) : (
        <div className="makos-scroll max-h-48 space-y-1 overflow-y-auto pr-1">
          {entries.map((entry) => {
            const tool = String(entry.details.tool ?? 'unknown');
            const durationMs = Number(entry.details.durationMs ?? 0);
            const args = String(entry.details.args ?? '{}');
            const result = String(entry.details.resultPreview ?? '');
            const ok = entry.status === 'ok';
            return (
              <details key={entry.id} className="group rounded-lg border border-border/40 px-2.5 py-1.5 transition-colors hover:border-plane-core/30">
                <summary className="flex cursor-pointer list-none items-center gap-2 text-[10px]">
                  <span
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      ok ? 'bg-plane-venus' : 'bg-destructive'
                    )}
                    aria-hidden
                  />
                  <span className="truncate font-mono text-foreground">{tool}</span>
                  <span className={cn('shrink-0 font-mono', ok ? 'text-plane-venus/80' : 'text-destructive')}>
                    {ok ? 'ok' : 'error'}
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground/70">{durationMs}ms</span>
                  <span className="ml-auto shrink-0 text-muted-foreground/60">{timeAgo(entry.createdAt)}</span>
                </summary>
                <div className="mt-1.5 space-y-1 border-t border-border/30 pt-1.5 font-mono text-[9px] leading-relaxed">
                  <div className="text-muted-foreground">
                    <span className="text-plane-core/80">args</span> {args.slice(0, 160)}
                  </div>
                  {result && (
                    <div className="text-muted-foreground">
                      <span className="text-plane-core/80">result</span> {result.slice(0, 220)}
                    </div>
                  )}
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Latency sparkline (pure SVG, per plane) ─────────────────────────────────

function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const points = values.slice(-24);
  if (points.length < 2) {
    return <div className="h-6 w-20 text-[9px] leading-6 text-muted-foreground/50">sampling…</div>;
  }
  const max = Math.max(...points, 1);
  const w = 80;
  const h = 24;
  const step = w / (points.length - 1);
  const path = points.map((v, i) => `${i === 0 ? 'M' : 'L'} ${(i * step).toFixed(1)} ${(h - 2 - (v / max) * (h - 6)).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const lastX = w;
  const lastY = h - 2 - (last / max) * (h - 6);
  return (
    <svg width={w} height={h} className={cn('shrink-0', className)} aria-hidden>
      <path d={`${path} L ${w} ${h} L 0 ${h} Z`} className="fill-current opacity-[0.14]" />
      <path d={path} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r={2.6} fill="currentColor" className="makos-pulse" />
    </svg>
  );
}

// ── Combined latency history chart (multi-line SVG) ─────────────────────────

function LatencyHistoryChart({ samples }: { samples: Array<Record<string, number>> }) {
  const planes = ['core', 'mercury', 'venus', 'mars'] as const;
  const colors: Record<string, string> = {
    core: 'oklch(0.7 0.17 350)',
    mercury: 'oklch(0.8 0.15 85)',
    venus: 'oklch(0.74 0.14 162)',
    mars: 'oklch(0.68 0.19 35)',
  };
  const w = 720;
  const h = 160;
  const padL = 42;
  const padR = 12;
  const padT = 10;
  const padB = 20;
  const allValues = samples.flatMap((s) => planes.map((p) => s[p] ?? 0));
  const maxV = Math.max(...allValues, 50);
  const niceMax = Math.ceil(maxV / 50) * 50;
  const x = (i: number) => padL + (i / Math.max(1, samples.length - 1)) * (w - padL - padR);
  const y = (v: number) => padT + (1 - v / niceMax) * (h - padT - padB);
  const hasData = planes.some((p) => samples.some((s) => (s[p] ?? 0) > 0));

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${w} ${h}`} className="min-w-[560px]">
        {/* gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line
              x1={padL} x2={w - padR}
              y1={padT + f * (h - padT - padB)} y2={padT + f * (h - padT - padB)}
              stroke="var(--mk-ink-soft)" strokeWidth={0.7}
              strokeDasharray={f === 1 ? undefined : '3 5'}
            />
            <text
              x={padL - 6} y={padT + f * (h - padT - padB) + 3}
              textAnchor="end" fontSize="8.5" fill="oklch(0.55 0.015 75)" fontFamily="monospace"
            >
              {Math.round(niceMax * (1 - f))}ms
            </text>
          </g>
        ))}
        {/* lines per plane */}
        {planes.map((p) => {
          const pts = samples.map((s, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(s[p] ?? 0).toFixed(1)}`).join(' ');
          const area = `${pts} L ${x(samples.length - 1).toFixed(1)} ${h - padB} L ${padL} ${h - padB} Z`;
          return (
            <g key={p}>
              <path d={area} fill={colors[p]} opacity={0.06} />
              <path d={pts} fill="none" stroke={colors[p]} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
              <circle cx={x(samples.length - 1)} cy={y(samples[samples.length - 1][p] ?? 0)} r={3} fill={colors[p]} className="makos-pulse" />
            </g>
          );
        })}
        {/* legend */}
        {planes.map((p, i) => (
          <g key={p} transform={`translate(${padL + i * 92}, ${h - 5})`}>
            <rect width={14} height={3} rx={1.5} y={-4} fill={colors[p]} />
            <text x={19} y={0} fontSize="9" fill="oklch(0.68 0.015 75)" fontFamily="monospace">
              {PLANE_GLYPHS[p]} {Math.round(samples[samples.length - 1][p] ?? 0)}ms
            </text>
          </g>
        ))}
        {!hasData && (
          <text x={w / 2} y={h / 2} textAnchor="middle" fontSize="10" fill="oklch(0.55 0.015 75)">
            All planes idle — latency appears when capabilities execute.
          </text>
        )}
      </svg>
    </div>
  );
}

// ── Animated mesh map ───────────────────────────────────────────────────────

function MeshMap({ edges }: { edges: Array<{ edge: string; description: string }> }) {
  // Layout: Core center, three planes around — full mesh render
  const core = { x: 350, y: 118 };
  const mercury = { x: 90, y: 26 };
  const venus = { x: 610, y: 26 };
  const mars = { x: 90, y: 210 };
  const positions: Record<string, { x: number; y: number }> = { core, mercury, venus, mars };
  const anchor = (p: { x: number; y: number }) => ({ x: p.x + 60, y: p.y + 22 });

  /** Curved bidirectional pair between two planes (two opposite arcs). */
  const pair = (a: string, b: string, idx: number) => {
    const pa = anchor(positions[a]);
    const pb = anchor(positions[b]);
    const mx = (pa.x + pb.x) / 2;
    const my = (pa.y + pb.y) / 2;
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const bow = 34;
    const c1x = mx + nx * bow;
    const c1y = my + ny * bow;
    const d1 = `M ${pa.x} ${pa.y} Q ${c1x} ${c1y} ${pb.x} ${pb.y}`;
    const d2 = `M ${pb.x} ${pb.y} Q ${mx - nx * bow} ${my - ny * bow} ${pa.x} ${pa.y}`;
    // label at one arc apex
    const lx = 0.25 * pa.x + 0.5 * c1x + 0.25 * pb.x;
    const ly = 0.25 * pa.y + 0.5 * c1y + 0.25 * pb.y;
    return (
      <g key={`pair-${a}-${b}-${idx}`}>
        <path id={`mesh-${a}-${b}-f`} d={d1} fill="none" stroke="oklch(0.55 0.06 50 / 0.4)" strokeWidth={1.3} strokeDasharray="4 5" />
        <path id={`mesh-${a}-${b}-r`} d={d2} fill="none" stroke="oklch(0.55 0.06 50 / 0.3)" strokeWidth={1.3} strokeDasharray="4 5" />
        <circle r={2.4} fill="oklch(0.72 0.1 60)">
          <animateMotion dur="2.6s" begin={`${idx * 0.45}s`} repeatCount="indefinite" path={d1} />
        </circle>
        <circle r={2.4} fill="oklch(0.72 0.1 60 / 0.75)">
          <animateMotion dur="2.6s" begin={`${idx * 0.45 + 1.3}s`} repeatCount="indefinite" path={d2} />
        </circle>
        <text x={lx + nx * 10} y={ly + ny * 10} textAnchor="middle" fontSize="9.5" fill="oklch(0.74 0.045 168)" fontFamily="monospace">
          {PLANE_GLYPHS[a]}↔{PLANE_GLYPHS[b]}
        </text>
      </g>
    );
  };

  return (
    <div>
      <svg viewBox="0 0 800 280" className="w-full">
        {/* Core routes to each plane */}
        {(['mercury', 'venus', 'mars'] as const).map((p, i) => {
          const from = anchor(positions.core);
          const to = anchor(positions[p]);
          const mx = (from.x + to.x) / 2;
          const my = (from.y + to.y) / 2 - 26;
          const d = `M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`;
          return (
            <g key={`route-${p}`}>
              <path d={d} fill="none" stroke="oklch(0.6 0.12 350 / 0.45)" strokeWidth={1.5} />
              <circle r={2.2} fill="oklch(0.7 0.17 350 / 0.9)">
                <animateMotion dur="2.2s" begin={`${i * 0.7}s`} repeatCount="indefinite" path={d} />
              </circle>
              <text x={mx} y={my - 5} textAnchor="middle" fontSize="9" fill="oklch(0.72 0.1 350)" fontFamily="monospace">route</text>
            </g>
          );
        })}
        {/* Bidirectional inter-plane pairs */}
        {pair('mercury', 'venus', 0)}
        {pair('mercury', 'mars', 1)}
        {pair('venus', 'mars', 2)}
        {/* Plane nodes */}
        {(['core', 'mercury', 'venus', 'mars'] as const).map((plane) => {
          const pos = positions[plane];
          const glyph = PLANE_GLYPHS[plane];
          const color =
            plane === 'core' ? 'oklch(0.7 0.17 350)' :
            plane === 'mercury' ? 'oklch(0.8 0.15 85)' :
            plane === 'venus' ? 'oklch(0.74 0.14 162)' :
            'oklch(0.68 0.19 35)';
          return (
            <motion.g
              key={plane}
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: plane === 'core' ? 0 : 0.15 }}
              style={{ transformOrigin: `${pos.x + 60}px ${pos.y + 22}px` }}
            >
              <rect x={pos.x} y={pos.y} width={120} height={44} rx={12} fill="var(--mk-raised)" stroke={color} strokeWidth={1.6} />
              <rect x={pos.x} y={pos.y} width={120} height={44} rx={12} fill={color} opacity={0.05} />
              <text x={pos.x + 16} y={pos.y + 27} fontSize="15" fill={color}>{glyph}</text>
              <text x={pos.x + 38} y={pos.y + 19} fontSize="11" fill="oklch(0.92 0.01 75)" fontWeight="600">
                {plane === 'core' ? 'Core' : plane === 'mercury' ? 'Mercury' : plane === 'venus' ? 'Venus' : 'Mars'}
              </text>
              <text x={pos.x + 38} y={pos.y + 33} fontSize="8" fill="oklch(0.55 0.015 75)" fontFamily="monospace">
                {plane === 'core' ? 'orchestration' : plane === 'mercury' ? 'data' : plane === 'venus' ? 'knowledge' : 'action'}
              </text>
            </motion.g>
          );
        })}
      </svg>
      <div className="mt-3 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {(edges ?? []).map((edge, i) => (
          <motion.div
            key={edge.edge}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: i * 0.05 }}
            className="flex items-start gap-2 rounded-lg border border-border/50 px-2.5 py-2 transition-colors hover:border-plane-core/30"
          >
            <Network className="mt-0.5 h-3 w-3 shrink-0 text-plane-core" />
            <div>
              <div className="font-mono text-[10px] text-plane-core">{edge.edge}</div>
              <div className="text-[10px] leading-relaxed text-muted-foreground">{edge.description}</div>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
