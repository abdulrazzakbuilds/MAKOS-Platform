'use client';

// ═══════════════════════════════════════════════════════════════════════════
// workflow-lab.tsx — AWEL Workflow Lab (workflow-surface design).
// Visual DAG inspection · FULL DAG EDITOR (drag nodes, param inspector,
// add/connect/delete, save with version bump) · live SSE node-status
// execution · templates · run history with per-step logs.
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Clock,
  Workflow as WorkflowIcon, Play, Loader2, Trash2, Plus, GitBranch,
  Pencil, Save, X, ZoomIn, ZoomOut, Crosshair, Link2, RotateCcw, CircleDot, Copy,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  makos, streamWorkflowRun, timeAgo,
  type WorkflowView, type DagNodeView, type DagEdgeView, type SourceView,
} from '@/lib/makos-client';
import { Section, Stat, EmptyState, Mono } from './legacy-shared';

/** Templates the user can register in one click (AWEL DAG presets). */
export type TemplateCategory = 'data' | 'knowledge' | 'guard' | 'mesh';

const TEMPLATE_CATEGORIES: Record<TemplateCategory, { label: string; glyph: string; className: string }> = {
  data: { label: 'Data', glyph: '◇', className: 'bg-plane-mercury/10 text-plane-mercury' },
  knowledge: { label: 'Knowledge', glyph: '◈', className: 'bg-plane-venus/10 text-plane-venus' },
  guard: { label: 'Guard', glyph: '▲', className: 'bg-plane-mars/10 text-plane-mars' },
  mesh: { label: 'Mesh', glyph: '◉', className: 'bg-plane-core/10 text-plane-core' },
};

const TEMPLATES: Array<{
  name: string;
  description: string;
  category: TemplateCategory;
  dag: { nodes: DagNodeView[]; edges: DagEdgeView[] };
}> = [
  {
    name: 'Monthly Revenue Digest',
    description: 'SQL monthly revenue → LLM executive summary → output',
    category: 'data',
    dag: {
      nodes: [
        { id: 'n1', kind: 'sql', label: 'Monthly Revenue SQL', params: { sourceId: '__DEMO__', sql: "SELECT strftime('%Y-%m', ordered_at) AS month, ROUND(SUM(total_amount),2) AS revenue FROM orders GROUP BY month ORDER BY month" }, x: 60, y: 60 },
        { id: 'n2', kind: 'llm', label: 'Executive Summary', params: { system: 'You are an executive data analyst. Be concise and quantitative.', prompt: 'Summarize this monthly revenue series and call out trend changes:\n{{n1}}' }, x: 330, y: 60 },
        { id: 'n3', kind: 'output', label: 'Final Digest', params: {}, x: 620, y: 60 },
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' },
      ],
    },
  },
  {
    name: 'Refund Rate Anomaly Watch',
    description: 'Channel refund stats → branch on anomaly → LLM alert or quiet output',
    category: 'guard',
    dag: {
      nodes: [
        { id: 'n1', kind: 'sql', label: 'Refunds by Channel', params: { sourceId: '__DEMO__', sql: "SELECT channel, SUM(CASE WHEN status='refunded' THEN 1 ELSE 0 END) AS refunds, COUNT(*) AS total FROM orders GROUP BY channel" }, x: 60, y: 80 },
        { id: 'n2', kind: 'branch', label: 'Refunds > 20?', params: { condition: 'rowcount>0' }, x: 340, y: 80 },
        { id: 'n3', kind: 'llm', label: 'Anomaly Alert', params: { system: 'You are a risk officer.', prompt: 'Write a brief alert about these refund counts:\n{{n1}}' }, x: 620, y: 20 },
        { id: 'n4', kind: 'output', label: 'Quiet Log', params: {}, x: 620, y: 160 },
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3', label: 'true' },
        { from: 'n2', to: 'n4', label: 'false' },
      ],
    },
  },
  {
    name: 'Top Products Report Pipeline',
    description: 'Top products SQL → LLM marketing narrative → join → output',
    category: 'mesh',
    dag: {
      nodes: [
        { id: 'n1', kind: 'sql', label: 'Top Products', params: { sourceId: '__DEMO__', sql: 'SELECT p.name, p.category, SUM(oi.quantity) AS units, ROUND(SUM(oi.quantity * oi.unit_price * (1 - oi.discount)), 2) AS revenue FROM order_items oi JOIN products p ON p.id = oi.product_id GROUP BY p.name ORDER BY revenue DESC LIMIT 10' }, x: 60, y: 40 },
        { id: 'n2', kind: 'llm', label: 'Marketing Narrative', params: { system: 'You are a product marketer.', prompt: 'Write a punchy narrative about these top products:\n{{n1}}' }, x: 340, y: 40 },
        { id: 'n3', kind: 'rag', label: 'Enrich from Knowledge', params: { query: 'product category performance analytics playbook', topK: 3 }, x: 340, y: 180 },
        { id: 'n4', kind: 'join', label: 'Merge', params: {}, x: 620, y: 110 },
        { id: 'n5', kind: 'output', label: 'Report', params: {}, x: 860, y: 110 },
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n1', to: 'n3' },
        { from: 'n2', to: 'n4' },
        { from: 'n3', to: 'n4' },
        { from: 'n4', to: 'n5' },
      ],
    },
  },
  {
    name: 'Policy Q&A Chain',
    description: 'Static question → Venus retrieval → grounded LLM answer → output',
    category: 'knowledge',
    dag: {
      nodes: [
        { id: 'n1', kind: 'input', label: 'Question', params: { value: 'What is our data retention period for analytics data?' }, x: 60, y: 80 },
        { id: 'n2', kind: 'rag', label: 'Retrieve Policy Context', params: { query: 'data retention period analytics policy', topK: 4 }, x: 330, y: 80 },
        { id: 'n3', kind: 'llm', label: 'Grounded Answer', params: { system: 'You are a compliance assistant. Answer ONLY from the provided context; if the context is insufficient, say so.', prompt: 'Context:\n{{n2.context}}\n\n---\nQuestion: {{n1.value}}' }, x: 620, y: 80 },
        { id: 'n4', kind: 'output', label: 'Answer', params: {}, x: 890, y: 80 },
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' },
        { from: 'n3', to: 'n4' },
      ],
    },
  },
  {
    name: 'Revenue CSV Extract',
    description: 'Revenue-by-country SQL → transform extract rows → machine-readable output',
    category: 'data',
    dag: {
      nodes: [
        { id: 'n1', kind: 'sql', label: 'Revenue by Country', params: { sourceId: '__DEMO__', sql: 'SELECT c.country, ROUND(SUM(o.total_amount),2) AS revenue, COUNT(*) AS orders FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.country ORDER BY revenue DESC' }, x: 60, y: 80 },
        { id: 'n2', kind: 'transform', label: 'Extract Rows Array', params: { expression: 'extract', field: 'rows' }, x: 340, y: 80 },
        { id: 'n3', kind: 'output', label: 'Row Payload', params: {}, x: 620, y: 80 },
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3' },
      ],
    },
  },
  {
    name: 'Enterprise VIP Radar',
    description: 'Top enterprise customers → branch on segment → LLM account briefing → output',
    category: 'data',
    dag: {
      nodes: [
        { id: 'n1', kind: 'sql', label: 'Top Enterprise Accounts', params: { sourceId: '__DEMO__', sql: "SELECT c.name, c.email, c.country, ROUND(SUM(o.total_amount),2) AS lifetime_value, COUNT(*) AS orders FROM customers c JOIN orders o ON o.customer_id = c.id WHERE c.segment = 'enterprise' GROUP BY c.id ORDER BY lifetime_value DESC LIMIT 5" }, x: 60, y: 90 },
        { id: 'n2', kind: 'branch', label: 'Any VIP Rows?', params: { condition: 'rowcount>0' }, x: 350, y: 90 },
        { id: 'n3', kind: 'llm', label: 'Account Briefing', params: { system: 'You are an enterprise account manager.', prompt: 'Write a short briefing on our top enterprise accounts with expansion opportunities:\n{{n1}}' }, x: 640, y: 30 },
        { id: 'n4', kind: 'output', label: 'No VIPs', params: {}, x: 640, y: 170 },
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3', label: 'true' },
        { from: 'n2', to: 'n4', label: 'false' },
      ],
    },
  },
  {
    name: 'Quarterly Business Review',
    description: 'Channel SQL + knowledge retrieval + briefing angle → join → LLM QBR → output',
    category: 'mesh',
    dag: {
      nodes: [
        { id: 'n1', kind: 'input', label: 'Review Angle', params: { value: 'Growth efficiency: which channels deserve more budget next quarter?' }, x: 60, y: 20 },
        { id: 'n2', kind: 'sql', label: 'Revenue by Channel', params: { sourceId: '__DEMO__', sql: "SELECT channel, strftime('%Y-%m', ordered_at) AS month, ROUND(SUM(total_amount),2) AS revenue FROM orders GROUP BY channel, month ORDER BY channel, month" }, x: 60, y: 110 },
        { id: 'n3', kind: 'rag', label: 'Playbook Context', params: { query: 'channel performance analytics playbook strategy', topK: 3 }, x: 60, y: 210 },
        { id: 'n4', kind: 'join', label: 'Merge Signals', params: {}, x: 400, y: 115 },
        { id: 'n5', kind: 'llm', label: 'QBR Writer', params: { system: 'You are a chief of staff writing a quarterly business review.', prompt: 'Review angle: {{n1.value}}\n\nChannel data:\n{{n2.rows}}\n\nInternal playbook context:\n{{n3.context}}\n\nWrite a crisp QBR section with a recommendation.' }, x: 660, y: 115 },
        { id: 'n6', kind: 'output', label: 'QBR Document', params: {}, x: 930, y: 115 },
      ],
      edges: [
        { from: 'n1', to: 'n4' },
        { from: 'n2', to: 'n4' },
        { from: 'n3', to: 'n4' },
        { from: 'n4', to: 'n5' },
        { from: 'n5', to: 'n6' },
      ],
    },
  },
  {
    name: 'Alert Webhook Dispatch',
    description: 'Pending-order backlog → branch → LLM ops alert → POST to an external sink',
    category: 'guard',
    dag: {
      nodes: [
        { id: 'n1', kind: 'sql', label: 'Pending Backlog', params: { sourceId: '__DEMO__', sql: "SELECT channel, COUNT(*) AS pending, ROUND(SUM(total_amount),2) AS at_stake FROM orders WHERE status = 'pending' GROUP BY channel ORDER BY pending DESC" }, x: 60, y: 90 },
        { id: 'n2', kind: 'branch', label: 'Backlog Exists?', params: { condition: 'rowcount>0' }, x: 350, y: 90 },
        { id: 'n3', kind: 'llm', label: 'Ops Alert', params: { system: 'You are an operations on-call engineer.', prompt: 'Draft a short ops alert for this pending-order backlog:\n{{n1}}' }, x: 640, y: 30 },
        { id: 'n4', kind: 'webhook', label: 'POST to Sink', params: { url: 'https://httpbin.org/status/200', payload: { alert: '{{n3.content}}', source: 'MAKOS AWEL' } }, x: 910, y: 30 },
        { id: 'n5', kind: 'output', label: 'All Clear', params: {}, x: 640, y: 170 },
      ],
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'n3', label: 'true' },
        { from: 'n3', to: 'n4' },
        { from: 'n2', to: 'n5', label: 'false' },
      ],
    },
  },
];

const NODE_KIND_STYLES: Record<string, { glyph: string; border: string; text: string }> = {
  input: { glyph: '⇥', border: 'border-plane-core/40', text: 'text-plane-core' },
  llm: { glyph: '◈', border: 'border-plane-core/40', text: 'text-plane-core' },
  sql: { glyph: '◇', border: 'border-plane-mercury/40', text: 'text-plane-mercury' },
  transform: { glyph: '⇄', border: 'border-plane-mercury/30', text: 'text-plane-mercury' },
  branch: { glyph: '⑂', border: 'border-plane-mars/40', text: 'text-plane-mars' },
  join: { glyph: '⨝', border: 'border-plane-mars/30', text: 'text-plane-mars' },
  rag: { glyph: '◈', border: 'border-plane-venus/40', text: 'text-plane-venus' },
  output: { glyph: '◎', border: 'border-plane-venus/30', text: 'text-plane-venus' },
  webhook: { glyph: '↯', border: 'border-plane-mars/30', text: 'text-plane-mars' },
  agent: { glyph: '◉', border: 'border-violet-400/40', text: 'text-violet-300' },
  tool: { glyph: '⚙', border: 'border-amber-400/40', text: 'text-amber-300' },
};

const NODE_KINDS: Array<{ kind: string; glyph: string; blurb: string }> = [
  { kind: 'input', glyph: '⇥', blurb: 'Static value entering the DAG' },
  { kind: 'sql', glyph: '◇', blurb: 'Read-only SQL against a data source' },
  { kind: 'llm', glyph: '◈', blurb: 'LLM completion with {{node}} templating' },
  { kind: 'rag', glyph: '◈', blurb: 'Hybrid retrieval from Venus corpus' },
  { kind: 'transform', glyph: '⇄', blurb: 'extract · json · template · csv' },
  { kind: 'branch', glyph: '⑂', blurb: 'Route on a condition expression' },
  { kind: 'join', glyph: '⨝', blurb: 'Merge multiple upstream outputs' },
  { kind: 'output', glyph: '◎', blurb: 'Terminal sink for the run' },
  { kind: 'webhook', glyph: '↯', blurb: 'POST results to an external URL' },
  { kind: 'agent', glyph: '◉', blurb: 'A real AI HQ employee runs this node' },
  { kind: 'tool', glyph: '⚙', blurb: 'Any governed tool (web_search, report…)' },
];

const NODE_W = 190;
const NODE_H = 52;

export function WorkflowLab() {
  const [workflows, setWorkflows] = useState<WorkflowView[]>([]);
  const [selected, setSelected] = useState<WorkflowView | null>(null);
  const [nodeStates, setNodeStates] = useState<Record<string, string>>({});
  const [runLog, setRunLog] = useState<Array<{ label: string; message: string; status: string }>>([]);
  const [running, setRunning] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Editor state ──────────────────────────────────────────
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<{ nodes: DagNodeView[]; edges: DagEdgeView[] } | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sources, setSources] = useState<SourceView[]>([]);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [templateFilter, setTemplateFilter] = useState<'all' | TemplateCategory>('all');

  // ── Batch "Run All" operator state ────────────────────────
  // Installs every template in order, runs each, surfaces a compact
  // batch summary so QA / demo sweeps take one click instead of eight.
  const [batchState, setBatchState] = useState<{
    running: boolean;
    /** Per-template status: 'pending' | 'installing' | 'running' | 'ok' | 'failed' */
    statuses: Record<string, 'pending' | 'installing' | 'running' | 'ok' | 'failed'>;
    /** Per-template durationMs / error captured during the run */
    durations: Record<string, number>;
    errors: Record<string, string>;
    /** Epoch of the latest batch — used to dismiss the panel */
    startedAt: number | null;
  }>({ running: false, statuses: {}, durations: {}, errors: {}, startedAt: null });

  const refresh = useCallback(async () => {
    try {
      const list = await makos.workflows();
      setWorkflows(list);
      setSelected((prev) => list.find((w) => w.id === prev?.id) ?? list[0] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workflows');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const dirty = useMemo(() => {
    if (!editing || !draft || !selected) return false;
    return JSON.stringify(draft) !== JSON.stringify(selected.dag);
  }, [editing, draft, selected]);

  const enterEdit = useCallback(async () => {
    if (!selected) return;
    setDraft(JSON.parse(JSON.stringify(selected.dag)));
    setEditing(true);
    setSelectedNodeId(null);
    setConnectFrom(null);
    setZoom(1);
    try {
      const list = await makos.sources();
      setSources(list);
    } catch { /* inspector degrades to plain inputs */ }
  }, [selected]);

  const exitEdit = useCallback(() => {
    setEditing(false);
    setDraft(null);
    setSelectedNodeId(null);
    setConnectFrom(null);
    setAddMenuOpen(false);
  }, []);

  const installTemplate = useCallback(
    async (template: (typeof TEMPLATES)[number]) => {
      setInstalling(true);
      setError(null);
      try {
        // Resolve __DEMO__ sourceId against the first connected source
        const srcs = await makos.sources();
        const demoSource = srcs[0];
        const dag = JSON.parse(JSON.stringify(template.dag));
        for (const node of dag.nodes) {
          if (node.params?.sourceId === '__DEMO__') {
            node.params.sourceId = demoSource?.id ?? '';
          }
        }
        const created = await makos.createWorkflow(template.name, template.description, dag);
        await refresh();
        const list = await makos.workflows();
        setSelected(list.find((w) => w.id === created.id) ?? null);
        toast.success('Template installed', { description: `${template.name} is live and runnable.` });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Install failed');
      } finally {
        setInstalling(false);
      }
    },
    [refresh]
  );

  const run = useCallback(async () => {
    if (!selected || running || editing) return;
    setRunning(true);
    setNodeStates({});
    setRunLog([]);
    try {
      await streamWorkflowRun(selected.id, {
        onNode: (node) =>
          setNodeStates((prev) => ({ ...prev, [node.nodeId]: node.status })),
        onLog: (entry) =>
          setRunLog((prev) => [...prev.slice(-40), { label: entry.label, message: entry.message, status: entry.status }]),
        onError: (message) => setError(message),
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Run failed');
    } finally {
      setRunning(false);
    }
  }, [selected, running, editing, refresh]);

  const remove = useCallback(
    async (id: string) => {
      await makos.deleteWorkflow(id);
      await refresh();
    },
    [refresh]
  );

  // template pattern: duplicate a DAG as a new draft in one click.
  const clone = useCallback(
    async (id: string) => {
      try {
        const created = await makos.cloneWorkflow(id);
        await refresh();
        const list = await makos.workflows();
        setSelected(list.find((w) => w.id === created.id) ?? null);
        toast.success('Workflow duplicated', { description: `${created.name} — v1 draft, ready to edit.` });
      } catch (err) {
        toast.error('Clone failed', { description: err instanceof Error ? err.message : 'Unknown error' });
      }
    },
    [refresh]
  );

  // ── Batch "Run All" ─────────────────────────────────────────────────
  // Walks every TEMPLATES entry, installs it (resolving __DEMO__ sourceId),
  // streams its run to completion, then captures the duration + status.
  // Sequential by design — parallel runs would race the SSE run state and
  // overload the LLM lane. The progress panel lets the user dismiss when done.
  const runAllTemplates = useCallback(
    async () => {
      if (batchState.running) return;
      const startedAt = Date.now();
      const statuses: Record<string, 'pending' | 'installing' | 'running' | 'ok' | 'failed'> = {};
      const durations: Record<string, number> = {};
      const errors: Record<string, string> = {};
      for (const t of TEMPLATES) statuses[t.name] = 'pending';
      setBatchState({ running: true, statuses, durations, errors, startedAt });

      // Resolve the demo source once — every template that needs a sourceId
      // points at __DEMO__ and we swap it for the first connected Mercury source.
      let demoSource: SourceView | undefined;
      try {
        const srcs = await makos.sources();
        demoSource = srcs[0];
      } catch {
        demoSource = undefined;
      }

      let succeeded = 0;
      let failed = 0;
      for (const template of TEMPLATES) {
        const label = template.name;
        try {
          // ── Install ────────────────────────────────────────────
          setBatchState((prev) => ({ ...prev, statuses: { ...prev.statuses, [label]: 'installing' } }));
          const dag = JSON.parse(JSON.stringify(template.dag));
          for (const node of dag.nodes) {
            if (node.params?.sourceId === '__DEMO__') {
              node.params.sourceId = demoSource?.id ?? '';
            }
          }
          const created = await makos.createWorkflow(template.name, template.description, dag);

          // ── Run ────────────────────────────────────────────────
          setBatchState((prev) => ({ ...prev, statuses: { ...prev.statuses, [label]: 'running' } }));
          const t0 = performance.now();
          let runError: string | null = null;
          try {
            await streamWorkflowRun(created.id, {
              onNode: () => { /* silent — batch view collapses per-node detail */ },
              onLog: () => { /* silent */ },
              onError: (message) => { runError = message; },
            });
          } catch (err) {
            runError = err instanceof Error ? err.message : 'Run failed';
          }
          const durationMs = Math.round(performance.now() - t0);
          durations[label] = durationMs;
          if (runError) {
            errors[label] = runError;
            statuses[label] = 'failed';
            failed++;
          } else {
            statuses[label] = 'ok';
            succeeded++;
          }
          setBatchState((prev) => ({
            ...prev,
            statuses: { ...prev.statuses, [label]: statuses[label] },
            durations: { ...prev.durations, [label]: durationMs },
            errors: { ...prev.errors, [label]: errors[label] ?? '' },
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Install failed';
          errors[label] = msg;
          statuses[label] = 'failed';
          failed++;
          setBatchState((prev) => ({
            ...prev,
            statuses: { ...prev.statuses, [label]: 'failed' },
            errors: { ...prev.errors, [label]: msg },
          }));
        }
      }
      setBatchState((prev) => ({ ...prev, running: false }));
      const totalDuration = Math.round((Date.now() - startedAt) / 100) / 10;
      toast.success('Batch complete', {
        description: `${succeeded}/${TEMPLATES.length} templates ran successfully · ${totalDuration}s total${failed ? ` · ${failed} failed` : ''}`,
      });
      void refresh();
    },
    [batchState.running, refresh]
  );

  const dismissBatch = useCallback(() => {
    setBatchState({ running: false, statuses: {}, durations: {}, errors: {}, startedAt: null });
  }, []);

  // ── Editor mutations (operate on draft) ───────────────────

  const moveNode = useCallback((id: string, x: number, y: number) => {
    setDraft((prev) =>
      prev ? { ...prev, nodes: prev.nodes.map((n) => (n.id === id ? { ...n, x: Math.max(4, Math.round(x)), y: Math.max(4, Math.round(y)) } : n)) } : prev
    );
  }, []);

  const updateNode = useCallback((id: string, patch: Partial<DagNodeView> & { params?: Record<string, unknown> }) => {
    setDraft((prev) =>
      prev ? { ...prev, nodes: prev.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) } : prev
    );
  }, []);

  const updateParam = useCallback((id: string, key: string, value: unknown) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            nodes: prev.nodes.map((n) =>
              n.id === id ? { ...n, params: { ...n.params, [key]: value } } : n
            ),
          }
        : prev
    );
  }, []);

  const addNode = useCallback((kind: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const id = `n${Date.now().toString(36).slice(-5)}`;
      const maxY = prev.nodes.reduce((m, n) => Math.max(m, n.y), 0);
      const def = NODE_KINDS.find((k) => k.kind === kind)!;
      const fresh: DagNodeView = {
        id,
        kind,
        label: `New ${def.glyph} ${def.kind}`,
        params: kind === 'llm' ? { system: '', prompt: '' } :
                kind === 'sql' ? { sourceId: sources[0]?.id ?? '', sql: 'SELECT * FROM orders LIMIT 5' } :
                kind === 'rag' ? { query: '', topK: 4 } :
                kind === 'branch' ? { condition: 'rowcount>0' } :
                kind === 'transform' ? { expression: 'identity' } :
                kind === 'input' ? { value: '' } :
                kind === 'webhook' ? { url: 'https://', payload: '{}' } :
                {},
        x: 60,
        y: maxY + 100,
      };
      setSelectedNodeId(id);
      return { ...prev, nodes: [...prev.nodes, fresh] };
    });
    setAddMenuOpen(false);
  }, [sources]);

  const deleteNode = useCallback((id: string) => {
    setDraft((prev) =>
      prev
        ? {
            nodes: prev.nodes.filter((n) => n.id !== id),
            edges: prev.edges.filter((e) => e.from !== id && e.to !== id),
          }
        : prev
    );
    setSelectedNodeId((cur) => (cur === id ? null : cur));
    setConnectFrom((cur) => (cur === id ? null : cur));
  }, []);

  const deleteEdge = useCallback((index: number) => {
    setDraft((prev) =>
      prev ? { ...prev, edges: prev.edges.filter((_, i) => i !== index) } : prev
    );
  }, []);

  /** Click behavior in edit mode: connect flow, otherwise selection. */
  const nodeClickEdit = useCallback((id: string) => {
    if (connectFrom && connectFrom !== id) {
      setDraft((prev) => {
        if (!prev) return prev;
        if (prev.edges.some((e) => e.from === connectFrom && e.to === id)) return prev;
        return { ...prev, edges: [...prev.edges, { from: connectFrom, to: id }] };
      });
      setConnectFrom(null);
      toast.success('Edge connected');
    } else if (connectFrom === id) {
      setConnectFrom(null);
    } else {
      setSelectedNodeId(id);
    }
  }, [connectFrom]);

  const saveDraft = useCallback(async () => {
    if (!selected || !draft) return;
    // Client-side validation: references, self-loops, cycles.
    const ids = new Set(draft.nodes.map((n) => n.id));
    const edges = draft.edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
    if (edges.length !== draft.edges.length) {
      toast.error('DAG invalid', { description: 'Edges must connect existing, distinct nodes.' });
      return;
    }
    const adj = new Map<string, string[]>();
    edges.forEach((e) => adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]));
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const hasCycle = (node: string): boolean => {
      if (visiting.has(node)) return true;
      if (visited.has(node)) return false;
      visiting.add(node);
      for (const next of adj.get(node) ?? []) if (hasCycle(next)) return true;
      visiting.delete(node);
      visited.add(node);
      return false;
    };
    for (const node of ids) if (hasCycle(node)) {
      toast.error('Cycle detected', { description: 'AWEL DAGs must be acyclic — remove the loop before saving.' });
      return;
    }
    if (draft.nodes.length === 0) {
      toast.error('Empty DAG', { description: 'Add at least one node before saving.' });
      return;
    }
    setSaving(true);
    try {
      const result = await makos.updateWorkflow(selected.id, { dag: { nodes: draft.nodes, edges } });
      toast.success('DAG saved', { description: `${selected.name} is now at version v${result.version}.` });
      exitEdit();
      await refresh();
    } catch (err) {
      toast.error('Save failed', { description: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setSaving(false);
    }
  }, [selected, draft, exitEdit, refresh]);

  return (
    <div className="space-y-5">
      <Section
        title="Workflow Lab"
        subtitle="Automations that run themselves — every step in order, every branch handled, every run recorded."
        plane="mercury"
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Workflows" value={workflows.length} plane="mercury" />
          <Stat label="Engine" value="Ordered" plane="mercury" hint="step-by-step runs" />
          <Stat label="Steps" value="9 kinds" plane="mercury" hint="ask · fetch · decide…" />
          <Stat label="Retries" value="3× backoff" plane="venus" hint="per node" />
        </div>
        {error && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <span className="flex-1">{error}</span>
            <button className="rounded px-1.5 hover:bg-destructive/20" onClick={() => setError(null)} aria-label="Dismiss error">✕</button>
          </div>
        )}
      </Section>

      <div className="grid gap-5 xl:grid-cols-[300px_1fr]">
        {/* ── Registry + templates ──────────────────── */}
        <div className="min-w-0 space-y-4">
          <Section title="Registry" plane="mercury" className="p-4">
            {workflows.length === 0 ? (
              <EmptyState glyph="✧" title="No workflows yet" hint="Install a template below — they run against the live demo database." />
            ) : (
              <div className="makos-scroll max-h-80 space-y-2 overflow-y-auto pr-1">
                {workflows.map((workflow) => (
                  <div
                    key={workflow.id}
                    className={cn(
                      'group cursor-pointer rounded-xl border px-3 py-2.5 transition-all',
                      selected?.id === workflow.id
                        ? 'border-plane-mercury/40 bg-plane-mercury/10'
                        : 'border-border/60 hover:border-plane-mercury/30'
                    )}
                    onClick={() => {
                      if (editing) return;
                      setSelected(workflow);
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <WorkflowIcon className="h-3.5 w-3.5 shrink-0 text-plane-mercury" />
                      <span className="truncate text-xs font-medium">{workflow.name}</span>
                      <button
                        className="ml-auto rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-plane-mercury group-hover:opacity-100"
                        onClick={(e) => {
                          e.stopPropagation();
                          void clone(workflow.id);
                        }}
                        aria-label="Duplicate workflow"
                        title="Duplicate as new draft"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                        onClick={(e) => {
                          e.stopPropagation();
                          void remove(workflow.id);
                        }}
                        aria-label="Delete workflow"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                      <span>{workflow.dag.nodes.length} nodes</span>
                      <span>v{workflow.version}</span>
                      {workflow.schedule?.enabled && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-violet-400/15 px-1.5 py-0.5 font-mono text-[9px] text-violet-300" title={`Automated — next run ${workflow.nextRunAt ? new Date(workflow.nextRunAt).toLocaleTimeString() : 'pending'}`}>
                          <span className="mk-live-dot" style={{ background: 'var(--color-violet-400, #a78bfa)', width: 5, height: 5 }} />
                          {workflow.schedule.intervalMinutes >= 1440 ? `${Math.round(workflow.schedule.intervalMinutes / 1440)}d` : workflow.schedule.intervalMinutes >= 60 ? `${Math.round(workflow.schedule.intervalMinutes / 60)}h` : `${workflow.schedule.intervalMinutes}m`}
                        </span>
                      )}
                      {workflow.recentRuns[0] && (
                        <span className={cn(
                          'rounded-full px-1.5 py-0.5',
                          workflow.recentRuns[0].status === 'succeeded' ? 'bg-plane-venus/10 text-plane-venus' :
                          workflow.recentRuns[0].status === 'failed' ? 'bg-destructive/10 text-destructive' :
                          'bg-plane-mercury/10 text-plane-mercury'
                        )}>
                          {workflow.recentRuns[0].status}
                        </span>
                      )}
                      <span className="ml-auto">{timeAgo(workflow.updatedAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section
            title="Templates"
            plane="mercury"
            className="p-4"
            subtitle="One click installs a live DAG — 8 presets across every plane. 'Run all' installs + executes each in sequence for QA sweeps."
            actions={
              <Button
                size="sm"
                variant="outline"
                className={cn(
                  'h-7 gap-1.5 border-plane-mercury/40 text-[10px] text-plane-mercury transition-colors hover:border-plane-mercury/70 hover:bg-plane-mercury/10 hover:text-plane-mercury',
                  batchState.running && 'makos-run-all-stripes',
                )}
                onClick={() => void runAllTemplates()}
                disabled={batchState.running || running || editing}
                title="Install + run every template sequentially and surface a batch summary"
              >
                {batchState.running ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                Run all {TEMPLATES.length}
              </Button>
            }
          >
            <div className="mb-3 flex flex-wrap items-center gap-1">
              {([
                { key: 'all' as const, label: `All ${TEMPLATES.length}` },
                { key: 'data' as const, label: '◇ Data' },
                { key: 'knowledge' as const, label: '◈ Knowledge' },
                { key: 'guard' as const, label: '▲ Guard' },
                { key: 'mesh' as const, label: '◉ Mesh' },
              ]).map((chip) => (
                <button
                  key={chip.key}
                  onClick={() => setTemplateFilter(chip.key)}
                  className={cn(
                    'rounded-md px-2 py-1 text-[10px] font-medium transition-all',
                    templateFilter === chip.key
                      ? 'bg-plane-mercury/15 text-plane-mercury'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  aria-pressed={templateFilter === chip.key}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <div className="makos-scroll max-h-[420px] space-y-2 overflow-y-auto pr-1">
              {TEMPLATES.filter((t) => templateFilter === 'all' || t.category === templateFilter).map((template) => {
                const bs = batchState.statuses[template.name];
                const bd = batchState.durations[template.name];
                const be = batchState.errors[template.name];
                return (
                  <div
                    key={template.name}
                    className={cn(
                      'rounded-xl border border-dashed px-3 py-2.5 transition-colors',
                      bs === 'ok' ? 'border-plane-venus/50 bg-plane-venus/5' :
                      bs === 'failed' ? 'border-destructive/50 bg-destructive/5' :
                      bs ? 'border-plane-mercury/50 bg-plane-mercury/5' :
                      'border-border/60 hover:border-plane-mercury/40'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-medium text-foreground">{template.name}</span>
                      {bs && (
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-wider',
                            bs === 'ok' && 'bg-plane-venus/15 text-plane-venus',
                            bs === 'failed' && 'bg-destructive/15 text-destructive',
                            bs === 'running' && 'bg-plane-mercury/15 text-plane-mercury',
                            bs === 'installing' && 'bg-plane-mercury/15 text-plane-mercury',
                            bs === 'pending' && 'bg-accent/40 text-muted-foreground',
                          )}
                          title={be || undefined}
                        >
                          {bs === 'running' && <Loader2 className="mr-0.5 inline h-2 w-2 animate-spin" />}
                          {bs}
                          {bd !== undefined && bs === 'ok' && ` · ${Math.round(bd)}ms`}
                        </span>
                      )}
                      <span
                        className={cn(
                          'ml-auto shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider',
                          TEMPLATE_CATEGORIES[template.category].className
                        )}
                        title={`${TEMPLATE_CATEGORIES[template.category].label} plane template`}
                      >
                        {TEMPLATE_CATEGORIES[template.category].glyph} {TEMPLATE_CATEGORIES[template.category].label}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-muted-foreground">{template.description}</div>
                    {be && (
                      <div className="mt-1 truncate rounded bg-destructive/10 px-1.5 py-0.5 text-[9px] text-destructive" title={be}>
                        ⚠ {be}
                      </div>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[9px] text-muted-foreground/70">
                      {template.dag.nodes.map((n) => (
                        <span key={n.id} className="rounded bg-accent/40 px-1 py-0.5 font-mono" title={n.label}>
                          {NODE_KIND_STYLES[n.kind]?.glyph ?? '·'} {n.kind}
                        </span>
                      ))}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-2 h-7 gap-1.5 text-[10px]"
                      onClick={() => void installTemplate(template)}
                      disabled={installing || batchState.running}
                    >
                      <Plus className="h-3 w-3" /> Install
                    </Button>
                  </div>
                );
              })}
            </div>

            {/* ── Batch progress panel ───────────────────────────────── */}
            <AnimatePresence>
              {batchState.startedAt && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className={cn(
                    'makos-hud mt-3 overflow-hidden rounded-xl border border-plane-mercury/30 bg-plane-mercury/5 p-3',
                    batchState.running && 'makos-batch-running',
                  )}
                >
                  <div className="mb-2 flex items-center gap-2">
                    <WorkflowIcon className="h-3.5 w-3.5 text-plane-mercury" />
                    <span className="text-[11px] font-semibold tracking-wide">
                      {batchState.running ? 'Batch running…' : 'Batch complete'}
                    </span>
                    <Mono className="text-[9px] text-muted-foreground">
                      {Object.values(batchState.statuses).filter((s) => s === 'ok').length}/{TEMPLATES.length} ok
                      {Object.values(batchState.statuses).some((s) => s === 'failed') && (
                        <span className="ml-1 text-destructive">
                          · {Object.values(batchState.statuses).filter((s) => s === 'failed').length} failed
                        </span>
                      )}
                    </Mono>
                    {!batchState.running && (
                      <button
                        onClick={dismissBatch}
                        className="ml-auto rounded-md border border-border/60 px-2 py-0.5 text-[9px] text-muted-foreground transition-colors hover:text-foreground"
                        aria-label="Dismiss batch panel"
                      >
                        dismiss
                      </button>
                    )}
                  </div>
                  {/* Progress bar */}
                  <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-[var(--mk-overlay)]">
                    <motion.div
                      className="h-full rounded-full bg-gradient-to-r from-plane-mercury to-plane-venus"
                      initial={{ width: 0 }}
                      animate={{
                        width: `${(Object.values(batchState.statuses).filter((s) => s === 'ok' || s === 'failed').length / TEMPLATES.length) * 100}%`,
                      }}
                      transition={{ duration: 0.4, ease: 'easeOut' }}
                    />
                  </div>
                  {/* Per-template grid */}
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {TEMPLATES.map((t) => {
                      const s = batchState.statuses[t.name] ?? 'pending';
                      const d = batchState.durations[t.name];
                      return (
                        <div
                          key={t.name}
                          className="flex items-center gap-2 rounded-md border border-border/40 bg-[var(--mk-input)] px-2 py-1 text-[10px]"
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              s === 'ok' && 'bg-plane-venus',
                              s === 'failed' && 'bg-destructive',
                              s === 'running' && 'makos-batch-dot-active bg-plane-mercury makos-pulse',
                              s === 'installing' && 'makos-batch-dot-active bg-plane-mercury makos-pulse',
                              s === 'pending' && 'bg-muted-foreground/40',
                            )}
                            aria-hidden
                          />
                          <span className="truncate text-foreground">{t.name}</span>
                          <span className={cn(
                            'ml-auto shrink-0 font-mono',
                            s === 'ok' ? 'text-plane-venus' : s === 'failed' ? 'text-destructive' : 'text-muted-foreground'
                          )}>
                            {s === 'ok' && d !== undefined ? `${Math.round(d)}ms` : s}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </Section>
        </div>

        {/* ── DAG canvas + runner ───────────────────── */}
        <div className="min-w-0 space-y-4">
          {selected ? (
            <>
              <Section
                title={selected.name}
                subtitle={selected.description || 'AWEL DAG'}
                plane="mercury"
                actions={
                  <div className="flex items-center gap-2">
                    {editing ? (
                      <>
                        {dirty && (
                          <span className="flex items-center gap-1 rounded-full bg-plane-mars/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-plane-mars">
                            <CircleDot className="h-2.5 w-2.5" /> unsaved
                          </span>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 text-[11px]"
                          onClick={exitEdit}
                          disabled={saving}
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Discard
                        </Button>
                        <Button
                          size="sm"
                          className="h-8 gap-1.5 text-[11px]"
                          onClick={() => void saveDraft()}
                          disabled={saving || !dirty}
                        >
                          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                          Save v{selected.version + 1}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 text-[11px]"
                          onClick={() => void enterEdit()}
                          disabled={running}
                        >
                          <Pencil className="h-3.5 w-3.5" /> Edit DAG
                        </Button>
                        <ScheduleControl
                          workflow={selected}
                          onChanged={(w) => setSelected({ ...selected, ...w })}
                        />
                        <Button size="sm" className={cn('h-8 gap-1.5 text-[11px]', running && 'makos-stripes')} onClick={() => void run()} disabled={running}>
                          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                          Run
                        </Button>
                      </>
                    )}
                  </div>
                }
              >
                {editing && draft ? (
                  <>
                    {/* Editor toolbar */}
                    <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-border/60 bg-[var(--mk-input-soft)] px-2 py-1.5">
                      <div className="relative">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1.5 text-[10px]"
                          onClick={() => setAddMenuOpen((o) => !o)}
                        >
                          <Plus className="h-3 w-3" /> Add node
                        </Button>
                        {addMenuOpen && (
                          <div className="absolute left-0 top-9 z-20 w-60 rounded-xl border border-border/70 bg-[var(--mk-raised)] p-1.5 shadow-xl backdrop-blur-xl">
                            {NODE_KINDS.map((k) => (
                              <button
                                key={k.kind}
                                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition-colors hover:bg-accent/50"
                                onClick={() => addNode(k.kind)}
                              >
                                <span className={cn('w-4 text-center font-mono', NODE_KIND_STYLES[k.kind]?.text)}>{k.glyph}</span>
                                <span className="font-medium">{k.kind}</span>
                                <span className="ml-auto truncate text-[9px] text-muted-foreground">{k.blurb}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant={connectFrom ? 'default' : 'outline'}
                        className={cn('h-7 gap-1.5 text-[10px]', connectFrom && 'bg-plane-mars/20 text-plane-mars hover:bg-plane-mars/30 hover:text-plane-mars')}
                        onClick={() => { setConnectFrom((c) => (c ? null : selectedNodeId)); setSelectedNodeId(null); }}
                      >
                        <Link2 className="h-3 w-3" /> {connectFrom ? 'Pick target…' : 'Connect'}
                      </Button>
                      {selectedNodeId && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1.5 text-[10px] text-destructive hover:border-destructive/50 hover:text-destructive"
                          onClick={() => deleteNode(selectedNodeId)}
                        >
                          <Trash2 className="h-3 w-3" /> Delete node
                        </Button>
                      )}
                      <div className="ml-auto flex items-center gap-1">
                        <button
                          className="rounded-lg border border-border/60 p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                          onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}
                          aria-label="Zoom out"
                        >
                          <ZoomOut className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-10 text-center font-mono text-[10px] text-muted-foreground">{Math.round(zoom * 100)}%</span>
                        <button
                          className="rounded-lg border border-border/60 p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                          onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.15).toFixed(2)))}
                          aria-label="Zoom in"
                        >
                          <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                        <button
                          className="rounded-lg border border-border/60 p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                          onClick={() => setZoom(1)}
                          aria-label="Reset zoom"
                          title="Reset zoom to 100%"
                        >
                          <Crosshair className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {/* Status hint */}
                    <div className="mb-2 flex items-center gap-2 rounded-lg bg-plane-mars/5 px-3 py-1.5 text-[10px] text-muted-foreground">
                      {connectFrom ? (
                        <>
                          <Link2 className="h-3 w-3 text-plane-mars" />
                          <span>
                            Connecting from <span className="font-mono text-plane-mars">{draft.nodes.find((n) => n.id === connectFrom)?.label ?? connectFrom}</span> — click the target node. Click it again to cancel.
                          </span>
                        </>
                      ) : (
                        <>
                          <GitBranch className="h-3 w-3 text-plane-mercury" />
                          <span>Drag nodes to reposition · click a node to inspect · click an edge badge (✕) to remove it · changes persist on Save.</span>
                        </>
                      )}
                    </div>
                    <DagCanvas
                      nodes={draft.nodes}
                      edges={draft.edges}
                      nodeStates={{}}
                      running={false}
                      editable
                      selectedNodeId={selectedNodeId}
                      connectFrom={connectFrom}
                      onNodeMove={moveNode}
                      onNodeClick={nodeClickEdit}
                      onEdgeDelete={deleteEdge}
                      zoom={zoom}
                    />
                  </>
                ) : (
                  <DagCanvas
                    nodes={selected.dag.nodes}
                    edges={selected.dag.edges}
                    nodeStates={nodeStates}
                    running={running}
                    editable={false}
                    zoom={zoom}
                    onZoomReset={() => setZoom(1)}
                  />
                )}
              </Section>

              {/* ── Node inspector (edit mode) ─────────────── */}
              {editing && draft && selectedNodeId && (
                <Section
                  title="Node inspector"
                  plane="mercury"
                  subtitle={`${NODE_KIND_STYLES[draft.nodes.find((n) => n.id === selectedNodeId)?.kind ?? '']?.glyph ?? ''} ${draft.nodes.find((n) => n.id === selectedNodeId)?.kind ?? ''} · ${selectedNodeId}`}
                >
                  <NodeInspector
                    node={draft.nodes.find((n) => n.id === selectedNodeId)!}
                    otherNodes={draft.nodes.filter((n) => n.id !== selectedNodeId)}
                    sources={sources}
                    onUpdate={updateNode}
                    onParam={updateParam}
                    onDelete={() => deleteNode(selectedNodeId)}
                  />
                </Section>
              )}

              {runLog.length > 0 && (
                <Section title="Run log" plane="mercury" subtitle="Live operator execution trail">
                  <div className="makos-scroll max-h-64 space-y-1 overflow-y-auto pr-1 font-mono text-[11px]">
                    <AnimatePresence initial={false}>
                      {runLog.map((entry, i) => (
                        <motion.div
                          key={i}
                          initial={{ opacity: 0, x: -8 }}
                          animate={{ opacity: 1, x: 0 }}
                          className="flex items-center gap-2 rounded-md px-2 py-1"
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              entry.status === 'succeeded' ? 'bg-plane-venus' :
                              entry.status === 'failed' ? 'bg-destructive' :
                              entry.status === 'running' ? 'bg-plane-mercury' : 'bg-muted-foreground'
                            )}
                          />
                          <span className="text-plane-mercury">[{entry.label}]</span>
                          <span className="truncate text-muted-foreground">{entry.message}</span>
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                </Section>
              )}

              {selected.recentRuns.length > 0 && (
                <Section title="Run history" plane="mercury">
                  <div className="space-y-1.5">
                    {selected.recentRuns.map((run) => (
                      <div key={run.id} className="flex items-center gap-2 rounded-lg border border-border/50 px-3 py-2 text-[11px]">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase',
                            run.status === 'succeeded' ? 'bg-plane-venus/15 text-plane-venus' :
                            run.status === 'failed' ? 'bg-destructive/15 text-destructive' :
                            'bg-plane-mercury/15 text-plane-mercury'
                          )}
                        >
                          {run.status}
                        </span>
                        <span className="text-muted-foreground">{timeAgo(run.startedAt)}</span>
                        {run.durationMs ? <span className="font-mono text-muted-foreground">{run.durationMs}ms</span> : null}
                        {run.error ? <span className="truncate text-destructive">{run.error}</span> : null}
                      </div>
                    ))}
                  </div>
                </Section>
              )}
            </>
          ) : (
            <Section title="DAG canvas" plane="mercury">
              <EmptyState glyph="✧" title="Select or install a workflow" hint="Templates install real DAGs bound to the demo data source." />
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Schedule control: the automation cadence for one workflow ───────────────

const SCHEDULE_PRESETS = [
  { label: '15m', minutes: 15 },
  { label: '30m', minutes: 30 },
  { label: '1h', minutes: 60 },
  { label: '6h', minutes: 360 },
  { label: '12h', minutes: 720 },
  { label: '24h', minutes: 1440 },
];

function ScheduleControl({
  workflow,
  onChanged,
}: {
  workflow: WorkflowView;
  onChanged: (patch: Partial<WorkflowView>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const interval = workflow.schedule?.intervalMinutes ?? 60;
  const enabled = !!workflow.schedule?.enabled;

  const apply = async (on: boolean, minutes: number) => {
    setBusy(true);
    try {
      const res = await makos.workflowSchedule(workflow.id, { enabled: on, intervalMinutes: minutes });
      onChanged({
        schedule: res.schedule ?? null,
        nextRunAt: res.nextRunAt ?? null,
      });
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <Button
        size="sm"
        variant="outline"
        className={cn('h-8 gap-1.5 text-[11px]', enabled && 'border-violet-400/40 text-violet-300 hover:border-violet-400/70')}
        onClick={() => setOpen((o) => !o)}
        title={enabled ? `Automated — every ${interval}m · next ${workflow.nextRunAt ? new Date(workflow.nextRunAt).toLocaleTimeString() : 'pending'}` : 'Automate on a cadence'}
      >
        <Clock className="h-3.5 w-3.5" />
        {enabled ? `every ${interval >= 1440 ? `${Math.round(interval / 1440)}d` : interval >= 60 ? `${Math.round(interval / 60)}h` : `${interval}m`}` : 'Automate'}
      </Button>
      {open && (
        <div className="absolute right-0 top-9 z-30 w-64 rounded-xl border border-border/70 bg-[var(--mk-raised)] p-3 shadow-xl backdrop-blur-xl">
          <div className="mb-2 text-[10px] uppercase tracking-widest text-muted-foreground">Run automatically</div>
          <div className="grid grid-cols-3 gap-1.5">
            {SCHEDULE_PRESETS.map((p) => (
              <button
                key={p.label}
                disabled={busy}
                onClick={() => void apply(true, p.minutes)}
                className={cn(
                  'rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors',
                  enabled && interval === p.minutes
                    ? 'border-violet-400/50 bg-violet-400/15 text-violet-200'
                    : 'border-border/60 text-muted-foreground hover:border-violet-400/40 hover:text-foreground'
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          {enabled && (
            <button
              disabled={busy}
              onClick={() => void apply(false, interval)}
              className="mt-2 w-full rounded-lg border border-destructive/30 px-2 py-1.5 text-[11px] text-destructive transition-colors hover:bg-destructive/10"
            >
              {busy ? <Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> : null}
              Stop automation
            </button>
          )}
          <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground/70">
            The scheduler ticks every 60s — due workflows run the full DAG with real AI employees.
          </p>
        </div>
      )}
    </div>
  );
}

// ── DAG canvas (SVG edges + positioned nodes, drag in edit mode) ────────────

function DagCanvas({
  nodes,
  edges,
  nodeStates,
  running,
  editable,
  selectedNodeId,
  connectFrom,
  onNodeMove,
  onNodeClick,
  onEdgeDelete,
  zoom,
  onZoomReset,
}: {
  nodes: DagNodeView[];
  edges: DagEdgeView[];
  nodeStates: Record<string, string>;
  running: boolean;
  editable?: boolean;
  selectedNodeId?: string | null;
  connectFrom?: string | null;
  onNodeMove?: (id: string, x: number, y: number) => void;
  onNodeClick?: (id: string) => void;
  onEdgeDelete?: (index: number) => void;
  zoom?: number;
  onZoomReset?: () => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; startClientX: number; startClientY: number; origX: number; origY: number } | null>(null);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const margin = editable ? 160 : 60;
  const width = Math.max(...nodes.map((n) => n.x + NODE_W + margin), 480);
  const height = Math.max(...nodes.map((n) => n.y + NODE_H + margin), 200);
  const z = zoom ?? 1;

  // ── Viewport tracking for the mini-map (click-to-scroll sync) ────────────
  const [viewport, setViewport] = useState({ left: 0, top: 0, width: 0, height: 0 });

  const syncViewport = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewport({
      left: el.scrollLeft / z,
      top: el.scrollTop / z,
      width: el.clientWidth / z,
      height: el.clientHeight / z,
    });
  }, [z]);

  useEffect(() => {
    syncViewport();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncViewport());
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncViewport]);

  /** Center the scroll container on a canvas-space point (mini-map click). */
  const scrollToCanvasPoint = useCallback((cx: number, cy: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      left: Math.max(0, Math.min(el.scrollWidth - el.clientWidth, cx * z - el.clientWidth / 2)),
      top: Math.max(0, Math.min(el.scrollHeight - el.clientHeight, cy * z - el.clientHeight / 2)),
      behavior: 'smooth',
    });
  }, [z]);

  /** Convert a client point into SVG user coordinates. */
  const toSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * width,
      y: ((clientY - rect.top) / rect.height) * height,
    };
  }, [width, height]);

  const handlePointerDown = useCallback((e: React.PointerEvent, node: DagNodeView) => {
    if (!editable || !onNodeMove) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    dragRef.current = {
      id: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: node.x,
      origY: node.y,
    };
  }, [editable, onNodeMove]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !onNodeMove) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const scale = rect.width > 0 ? width / rect.width : 1;
    const dx = (e.clientX - drag.startClientX) * scale;
    const dy = (e.clientY - drag.startClientY) * scale;
    onNodeMove(drag.id, drag.origX + dx, drag.origY + dy);
  }, [onNodeMove, width]);

  const handlePointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  return (
    <div className="relative">
      <div
        ref={scrollRef}
        onScroll={syncViewport}
        className="makos-scroll overflow-auto rounded-xl border border-border/60 bg-[var(--mk-input)] p-2"
      >
        <div style={{ width: width * z, height: height * z }} className="relative">
          <div style={{ transform: `scale(${z})`, transformOrigin: 'top left' }} className="absolute left-0 top-0">
            <svg
              ref={svgRef}
              width={width}
              height={height}
              className="block"
              onPointerMove={editable ? handlePointerMove : undefined}
              onPointerUp={editable ? handlePointerUp : undefined}
            >
              <defs>
                <pattern id="dag-grid" width="26" height="26" patternUnits="userSpaceOnUse">
                  <circle cx="1.2" cy="1.2" r="1.1" fill="var(--mk-ink-soft)" />
                </pattern>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--mk-ink-soft)" />
                </marker>
                <marker id="arrow-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="oklch(0.68 0.19 35)" />
                </marker>
              </defs>
              <rect width={width} height={height} fill="url(#dag-grid)" />

              {edges.map((edge, i) => {
                const from = nodeById.get(edge.from);
                const to = nodeById.get(edge.to);
                if (!from || !to) return null;
                const x1 = from.x + NODE_W - 8;
                const y1 = from.y + NODE_H / 2;
                const x2 = to.x + 8;
                const y2 = to.y + NODE_H / 2;
                const midX = (x1 + x2) / 2;
                const d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2 - 8} ${y2}`;
                const hot = nodeStates[edge.to] === 'succeeded';
                const active = running && nodeStates[edge.to] === 'running';
                return (
                  <g key={`${edge.from}->${edge.to}-${i}`}>
                    <path
                      id={`edge-${i}`}
                      d={d}
                      fill="none"
                      stroke={
                        hot ? 'oklch(0.74 0.14 162 / 0.7)' :
                        active ? 'oklch(0.8 0.15 85)' :
                        editable ? 'oklch(0.5 0.02 168)' :
                        'var(--mk-ink-soft)'
                      }
                      strokeWidth={1.6}
                      strokeDasharray={active ? '5 4' : undefined}
                      markerEnd={editable ? 'url(#arrow-hot)' : 'url(#arrow)'}
                    >
                      {active ? (
                        <animate attributeName="stroke-dashoffset" from="9" to="0" dur="0.5s" repeatCount="indefinite" />
                      ) : null}
                    </path>
                    {active && (
                      <circle r="3" fill="oklch(0.8 0.15 85)">
                        <animateMotion dur="1.3s" repeatCount="indefinite" path={d} />
                      </circle>
                    )}
                    {edge.label && (
                      <text x={midX} y={(y1 + y2) / 2 - 6} textAnchor="middle" fontSize="9" fill="oklch(0.68 0.19 35)" fontFamily="monospace">
                        {edge.label}
                      </text>
                    )}
                    {editable && onEdgeDelete && (
                      <g
                        className="cursor-pointer"
                        onClick={() => onEdgeDelete(i)}
                      >
                        <circle cx={midX} cy={(y1 + y2) / 2 + (edge.label ? 10 : 4)} r="7" fill="var(--mk-overlay)" stroke="oklch(0.62 0.21 22 / 0.7)" />
                        <text x={midX} y={(y1 + y2) / 2 + (edge.label ? 13.5 : 7.5)} textAnchor="middle" fontSize="9" fill="oklch(0.72 0.19 22)" fontWeight="700">✕</text>
                      </g>
                    )}
                  </g>
                );
              })}

              {nodes.map((node) => {
                const style = NODE_KIND_STYLES[node.kind] ?? NODE_KIND_STYLES.output;
                const state = nodeStates[node.id] ?? 'idle';
                const isSelected = editable && selectedNodeId === node.id;
                const isConnectSrc = editable && connectFrom === node.id;
                return (
                  <motion.g
                    key={node.id}
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: state === 'running' ? 1.04 : 1 }}
                    transition={{ duration: 0.3 }}
                    style={{ transformOrigin: `${node.x + NODE_W / 2}px ${node.y + NODE_H / 2}px` }}
                    className={editable ? 'cursor-grab active:cursor-grabbing' : undefined}
                    onPointerDown={(e) => handlePointerDown(e, node)}
                    onClick={() => {
                      if (editable && onNodeClick) onNodeClick(node.id);
                    }}
                  >
                    <title>{`${node.label} · ${node.kind}`}</title>
                    <rect
                      x={node.x}
                      y={node.y}
                      width={NODE_W}
                      height={NODE_H}
                      rx={10}
                      className={cn(state === 'succeeded' ? 'fill-[var(--mk-overlay)]' : 'fill-[var(--mk-raised)]')}
                      stroke={
                        isConnectSrc ? 'oklch(0.68 0.19 35)' :
                        isSelected ? 'oklch(0.8 0.15 85)' :
                        state === 'succeeded' ? 'oklch(0.74 0.14 162)' :
                        state === 'running' ? 'oklch(0.8 0.15 85)' :
                        state === 'failed' ? 'oklch(0.62 0.21 22)' :
                        'var(--mk-ink-soft)'
                      }
                      strokeWidth={isSelected || isConnectSrc || state === 'running' ? 2.2 : 1.4}
                      strokeDasharray={isConnectSrc ? '6 4' : undefined}
                    >
                      {state === 'running' ? (
                        <animate attributeName="stroke-opacity" values="1;0.4;1" dur="1.2s" repeatCount="indefinite" />
                      ) : null}
                    </rect>
                    <text x={node.x + 14} y={node.y + 23} fontSize="13" fill="currentColor" className={style.text}>
                      {style.glyph}
                    </text>
                    <text x={node.x + 34} y={node.y + 22} fontSize="10.5" fill="oklch(0.92 0.01 75)" fontWeight="600">
                      {node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label}
                    </text>
                    <text x={node.x + 34} y={node.y + 37} fontSize="8.5" fill="oklch(0.55 0.015 75)" fontFamily="monospace">
                      {node.kind}{state !== 'idle' ? ` · ${state}` : ''}
                    </text>
                    {state === 'succeeded' && (
                      <circle cx={node.x + NODE_W - 14} cy={node.y + 13} r="4" fill="oklch(0.74 0.14 162)" />
                    )}
                    {state === 'failed' && (
                      <circle cx={node.x + NODE_W - 14} cy={node.y + 13} r="4" fill="oklch(0.62 0.21 22)" />
                    )}
                    {editable && (
                      <circle
                        cx={node.x + NODE_W}
                        cy={node.y + NODE_H / 2}
                        r="5"
                        fill={isConnectSrc ? 'oklch(0.68 0.19 35)' : 'var(--mk-ink-soft)'}
                        stroke="oklch(0.5 0.02 168)"
                        strokeWidth="1"
                      />
                    )}
                  </motion.g>
                );
              })}
            </svg>
          </div>
        </div>
      </div>
      {/* Mini-map — pocket overview of the whole DAG (editor DNA) */}
      <DagMiniMap
        nodes={nodes}
        edges={edges}
        nodeStates={nodeStates}
        canvasWidth={width}
        canvasHeight={height}
        selectedNodeId={selectedNodeId}
        running={running}
        viewport={viewport}
        onScrollTo={scrollToCanvasPoint}
      />
      <div className="flex flex-wrap items-center gap-3 px-2 py-1.5 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <GitBranch className="h-3 w-3" />
          {nodes.length} operators · {edges.length} edges ·<Mono>topological execution</Mono>
        </span>
        {editable && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full border border-[oklch(0.5 0.02 168)] bg-[var(--mk-ink-soft)]" />
            output port — drag from node body, edges connect via Connect tool
          </span>
        )}
      </div>
    </div>
  );
}

// ── Mini-map — pocket DAG overview (editor DNA, like an IDE minimap) ────────

function DagMiniMap({
  nodes,
  edges,
  nodeStates,
  canvasWidth,
  canvasHeight,
  selectedNodeId,
  running,
  viewport,
  onScrollTo,
}: {
  nodes: DagNodeView[];
  edges: DagEdgeView[];
  nodeStates: Record<string, string>;
  canvasWidth: number;
  canvasHeight: number;
  selectedNodeId?: string | null;
  running: boolean;
  /** Current scroll viewport in CANVAS units (zoom-normalized). */
  viewport: { left: number; top: number; width: number; height: number };
  /** Click-to-center: receives canvas coords, scrolls the main canvas. */
  onScrollTo?: (cx: number, cy: number) => void;
}) {
  const MW = 148;
  const MH = 92;
  const svgRef = useRef<SVGSVGElement>(null);
  // Only show when the DAG is big enough to benefit from an overview
  if (nodes.length < 3) return null;
  const scale = Math.min(MW / canvasWidth, MH / canvasHeight);
  const ox = (MW - canvasWidth * scale) / 2;
  const oy = (MH - canvasHeight * scale) / 2;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const tx = (x: number) => ox + x * scale;
  const ty = (y: number) => oy + y * scale;

  // Is the DAG actually scrollable (viewport smaller than canvas)?
  const scrollable =
    viewport.width > 0 &&
    (viewport.width < canvasWidth - 1 || viewport.height < canvasHeight - 1);

  /** Mini-map click → canvas coords → center the main canvas there. */
  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!onScrollTo || !scrollable) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * MW;
    const my = ((e.clientY - rect.top) / rect.height) * MH;
    const cx = (mx - ox) / scale;
    const cy = (my - oy) / scale;
    onScrollTo(cx, cy);
  };

  const stateFill = (state: string): string =>
    state === 'succeeded' ? 'oklch(0.74 0.14 162 / 0.85)' :
    state === 'running' ? 'oklch(0.8 0.15 85)' :
    state === 'failed' ? 'oklch(0.62 0.21 22)' :
    'var(--mk-ink-soft)';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.35, delay: 0.15 }}
      className="makos-minimap absolute right-3 top-3 z-10 rounded-lg border border-border/60 bg-[var(--mk-sunken)] p-1 shadow-2xl backdrop-blur-md"
      title="DAG overview — click anywhere to jump the canvas there"
    >
      <div className="flex items-center gap-1.5 px-1 pb-0.5 pt-0.5 text-[7px] uppercase tracking-[0.18em] text-muted-foreground">
        <span>overview · {nodes.length} ops</span>
        {scrollable && (
          <span className="ml-auto rounded bg-plane-mercury/15 px-1 py-0 text-[6.5px] tracking-normal text-plane-mercury">
            click to jump
          </span>
        )}
      </div>
      <svg
        ref={svgRef}
        width={MW}
        height={MH}
        className={cn('block overflow-visible rounded-sm', scrollable ? 'cursor-crosshair' : undefined)}
        onClick={handleClick}
      >
        {/* edges as thin strokes */}
        {edges.map((edge, i) => {
          const from = nodeById.get(edge.from);
          const to = nodeById.get(edge.to);
          if (!from || !to) return null;
          const active = running && nodeStates[edge.to] === 'running';
          return (
            <line
              key={`mm-e-${i}`}
              x1={tx(from.x + NODE_W - 8)} y1={ty(from.y + NODE_H / 2)}
              x2={tx(to.x + 8)} y2={ty(to.y + NODE_H / 2)}
              stroke={active ? 'oklch(0.8 0.15 85)' : 'oklch(0.5 0.02 168 / 0.6)'}
              strokeWidth={active ? 1.1 : 0.7}
            />
          );
        })}
        {/* nodes as tiny rounded rects with glyph dots */}
        {nodes.map((node) => {
          const state = nodeStates[node.id] ?? 'idle';
          const isSelected = selectedNodeId === node.id;
          return (
            <rect
              key={`mm-n-${node.id}`}
              x={tx(node.x)}
              y={ty(node.y)}
              width={NODE_W * scale}
              height={Math.max(3, NODE_H * scale)}
              rx={1.5}
              fill={stateFill(state)}
              stroke={isSelected ? 'oklch(0.92 0.01 75 / 0.9)' : 'oklch(0.5 0.02 168 / 0.5)'}
              strokeWidth={isSelected ? 1 : 0.5}
              className={running && state === 'running' ? 'makos-edge-pulse' : undefined}
            >
              <title>{`${node.label} · ${state}`}</title>
            </rect>
          );
        })}
        {/* viewport rectangle — the live window into the big canvas */}
        {scrollable && (
          <rect
            className="makos-minimap-viewport"
            x={tx(viewport.left)}
            y={ty(viewport.top)}
            width={Math.max(4, viewport.width * scale)}
            height={Math.max(3, viewport.height * scale)}
            rx={2}
            fill="oklch(0.8 0.15 85 / 0.08)"
            stroke="oklch(0.8 0.15 85 / 0.85)"
            strokeWidth={1.1}
            strokeDasharray="3 2"
          />
        )}
      </svg>
    </motion.div>
  );
}

// ── Node inspector — kind-aware param editing ───────────────────────────────

function NodeInspector({
  node,
  otherNodes,
  sources,
  onUpdate,
  onParam,
  onDelete,
}: {
  node: DagNodeView;
  otherNodes: DagNodeView[];
  sources: SourceView[];
  onUpdate: (id: string, patch: Partial<DagNodeView>) => void;
  onParam: (id: string, key: string, value: unknown) => void;
  onDelete: () => void;
}) {
  const style = NODE_KIND_STYLES[node.kind] ?? NODE_KIND_STYLES.output;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Label</span>
          <input
            className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-xs text-foreground outline-none transition-colors focus:border-plane-mercury/50"
            value={node.label}
            onChange={(e) => onUpdate(node.id, { label: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Kind</span>
          <select
            className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-xs text-foreground outline-none transition-colors focus:border-plane-mercury/50"
            value={node.kind}
            onChange={(e) => onUpdate(node.id, { kind: e.target.value })}
          >
            {NODE_KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>{k.glyph} {k.kind}</option>
            ))}
          </select>
        </label>
      </div>

      {/* Kind-specific params */}
      {node.kind === 'sql' && (
        <>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Data source</span>
            <select
              className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-plane-mercury/50"
              value={String(node.params.sourceId ?? '')}
              onChange={(e) => onParam(node.id, 'sourceId', e.target.value)}
            >
              <option value="">— pick a source —</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.type})</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">SQL (read-only enforced)</span>
            <textarea
              rows={4}
              className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
              value={String(node.params.sql ?? '')}
              onChange={(e) => onParam(node.id, 'sql', e.target.value)}
              spellCheck={false}
            />
          </label>
        </>
      )}

      {node.kind === 'llm' && (
        <>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">System prompt</span>
            <textarea
              rows={2}
              className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
              value={String(node.params.system ?? '')}
              onChange={(e) => onParam(node.id, 'system', e.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">
              Prompt — reference upstream outputs as <Mono className="text-plane-mercury">{'{{nodeId}}'}</Mono>
            </span>
            <textarea
              rows={4}
              className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
              value={String(node.params.prompt ?? '')}
              onChange={(e) => onParam(node.id, 'prompt', e.target.value)}
            />
          </label>
          {otherNodes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
              <span>available refs:</span>
              {otherNodes.map((n) => (
                <button
                  key={n.id}
                  className="rounded bg-accent/50 px-1.5 py-0.5 font-mono text-[10px] text-plane-mercury transition-colors hover:bg-plane-mercury/20"
                  onClick={() => onParam(node.id, 'prompt', `${String(node.params.prompt ?? '')}\n{{${n.id}}}`)}
                  title={`Append {{${n.id}}} (${n.label}) to the prompt`}
                >
                  {n.id}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {node.kind === 'agent' && (
        <>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">
              Goal — a real AI HQ employee runs this node (reference upstream as <Mono className="text-plane-mercury">{'{{nodeId}}'}</Mono>)
            </span>
            <textarea
              rows={4}
              className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-violet-400/50"
              value={String(node.params.goal ?? '')}
              onChange={(e) => onParam(node.id, 'goal', e.target.value)}
              placeholder="Profile the sales dataset and write a 3-line pulse summary."
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Employee (optional)</span>
              <input
                className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-violet-400/50"
                value={String(node.params.employee ?? '')}
                onChange={(e) => onParam(node.id, 'employee', e.target.value)}
                placeholder="auto-picks the best"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Steps for long missions</span>
              <input
                type="number"
                min={0}
                max={500}
                className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-violet-400/50"
                value={String(node.params.totalSteps ?? 0)}
                onChange={(e) => onParam(node.id, 'totalSteps', Math.max(0, Number(e.target.value) || 0))}
              />
            </label>
          </div>
        </>
      )}

      {node.kind === 'tool' && (
        <>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">
              Tool id — any governed tool in the belt
            </span>
            <input
              className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-xs text-foreground outline-none focus:border-amber-400/50"
              value={String(node.params.tool ?? '')}
              onChange={(e) => onParam(node.id, 'tool', e.target.value)}
              placeholder="web_search · sql_query · generate_report · super_rag …"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Tool args (JSON, <Mono className="text-plane-mercury">{'{{nodeId}}'}</Mono> refs resolve)</span>
            <textarea
              rows={3}
              className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none focus:border-amber-400/50"
              value={typeof node.params.args === 'string' ? String(node.params.args) : JSON.stringify(node.params.args ?? {}, null, 2)}
              onChange={(e) => {
                try {
                  onParam(node.id, 'args', JSON.parse(e.target.value || '{}'));
                } catch {
                  /* keep typing — store raw string, parse on save */
                  onParam(node.id, 'args', e.target.value);
                }
              }}
              placeholder={'{"query": "latest AI agent platforms"}'}
            />
          </label>
        </>
      )}

      {node.kind === 'rag' && (
        <>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Retrieval query</span>
            <input
              className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-plane-mercury/50"
              value={String(node.params.query ?? '')}
              onChange={(e) => onParam(node.id, 'query', e.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">topK (1–12)</span>
            <input
              type="number"
              min={1}
              max={12}
              className="w-24 rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-plane-mercury/50"
              value={Number(node.params.topK ?? 4)}
              onChange={(e) => onParam(node.id, 'topK', Math.max(1, Math.min(12, Number(e.target.value) || 4)))}
            />
          </label>
        </>
      )}

      {node.kind === 'branch' && (
        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">
            Condition — e.g. <Mono>rowcount&gt;0</Mono>, <Mono>else</Mono>, <Mono>value:high</Mono>
          </span>
          <input
            className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
            value={String(node.params.condition ?? '')}
            onChange={(e) => onParam(node.id, 'condition', e.target.value)}
          />
        </label>
      )}

      {node.kind === 'transform' && (
        <>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Expression</span>
            <select
              className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-plane-mercury/50"
              value={String(node.params.expression ?? 'identity')}
              onChange={(e) => onParam(node.id, 'expression', e.target.value)}
            >
              <option value="identity">identity — pass through</option>
              <option value="extract">extract — pull one field</option>
              <option value="json">json — serialize to JSON text</option>
              <option value="template">template — string interpolate</option>
              <option value="csv">csv — rows to CSV</option>
            </select>
          </label>
          {String(node.params.expression ?? 'identity') === 'extract' && (
            <label className="block">
              <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Field to extract</span>
              <input
                className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
                value={String(node.params.field ?? 'value')}
                onChange={(e) => onParam(node.id, 'field', e.target.value)}
              />
            </label>
          )}
          {String(node.params.expression ?? 'identity') === 'template' && (
            <label className="block">
              <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Template (uses {'{{field}}'} refs)</span>
              <textarea
                rows={2}
                className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
                value={String(node.params.template ?? '')}
                onChange={(e) => onParam(node.id, 'template', e.target.value)}
              />
            </label>
          )}
        </>
      )}

      {node.kind === 'input' && (
        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Input value</span>
          <textarea
            rows={3}
            className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
            value={String(node.params.value ?? '')}
            onChange={(e) => onParam(node.id, 'value', e.target.value)}
          />
        </label>
      )}

      {node.kind === 'webhook' && (
        <>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Target URL</span>
            <input
              className="w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
              value={String(node.params.url ?? '')}
              onChange={(e) => onParam(node.id, 'url', e.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-widest text-muted-foreground">Payload (JSON or template)</span>
            <textarea
              rows={2}
              className="makos-scroll w-full rounded-lg border border-border/60 bg-[var(--mk-sunken)] px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none focus:border-plane-mercury/50"
              value={String(node.params.payload ?? '{}')}
              onChange={(e) => onParam(node.id, 'payload', e.target.value)}
            />
          </label>
        </>
      )}

      {(node.kind === 'join' || node.kind === 'output') && (
        <div className="rounded-lg border border-dashed border-border/50 px-3 py-2.5 text-[11px] text-muted-foreground">
          <span className={cn('mr-1.5 font-mono', style.text)}>{style.glyph}</span>
          {node.kind === 'join'
            ? 'Join merges every incoming output keyed by source node id — no parameters to tune.'
            : 'Output is the terminal sink; the run result is whatever arrives on its first edge.'}
        </div>
      )}

      <div className="flex items-center justify-between border-t border-border/40 pt-2">
        <span className="font-mono text-[10px] text-muted-foreground">id {node.id} · x{node.x} y{node.y}</span>
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1.5 text-[10px] text-destructive hover:border-destructive/50 hover:text-destructive"
          onClick={onDelete}
        >
          <Trash2 className="h-3 w-3" /> Delete node
        </Button>
      </div>
    </div>
  );
}
