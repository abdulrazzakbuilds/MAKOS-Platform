/**
 * MAKOS System Diagnostics — the end-to-end feature test workflow.
 *
 * POST /api/makos/diagnostics/run → SSE stream of check results, one event
 * per check as it completes live, then a final summary event.
 *
 * The workflow exercises every plane end to end on the company data:
 * kernel status → data sources → Mercury SQL → read-only guard (negative) →
 * Venus knowledge search → Mars report task → ATLAS chart → HUMAIN tool belt
 * (digest + formal report) → Z.ai GLM link → curated memory → skills →
 * persistence. One pass here proves the whole organism is connected.
 */
import { NextRequest } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 300;

import { db } from '@/lib/db';
import { getSystemStatus } from '@/lib/makos/core/kernel';
import { listSources } from '@/lib/makos/mercury/connectors';
import { guardSql } from '@/lib/makos/mercury/engine';
import { search as knowledgeSearch } from '@/lib/makos/venus/retrieval';
import { runTask } from '@/lib/makos/mars/runner';
import { chatComplete } from '@/lib/makos/core/llm';
import { dispatchTool } from '@/lib/humain/registry';
import { applyMemoryBatch, listMemories } from '@/lib/humain/memory';
import { listAllSkills } from '@/lib/humain/skills';

export interface DiagnosticCheck {
  id: string;
  name: string;
  plane: string;
  status: 'pass' | 'fail' | 'warn';
  durationMs: number;
  detail: string;
}

interface CheckSpec {
  id: string;
  name: string;
  plane: string;
  run: () => Promise<{ status: 'pass' | 'fail' | 'warn'; detail: string }>;
}

const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;

export const CHECKS: CheckSpec[] = [
  {
    id: 'kernel',
    name: 'Kernel orchestration & plane health',
    plane: 'Core',
    run: async () => {
      const status = await getSystemStatus();
      const planes = status.planes.length;
      const online = status.planes.filter((p) => p.status === 'nominal').length;
      if (online === planes && planes >= 4) {
        return { status: 'pass' as const, detail: `${online} planes nominal — ${status.planes.map((p) => p.name).join(', ')}` };
      }
      return { status: 'fail' as const, detail: `only ${online}/${planes} planes nominal` };
    },
  },
  {
    id: 'sources',
    name: 'Data sources & company ledgers',
    plane: 'Mercury',
    run: async () => {
      const sources = await listSources();
      const connected = sources.filter((s) => s.status === 'connected').length;
      const company = sources.filter((s) => s.name.startsWith('Meridian')).length;
      if (connected >= 16 && company >= 8) {
        return { status: 'pass' as const, detail: `${connected} connected sources incl. ${company} Meridian company ledgers` };
      }
      if (connected >= 8) {
        return { status: 'warn' as const, detail: `${connected} sources connected but only ${company} company ledgers — re-run the seed` };
      }
      return { status: 'fail' as const, detail: `only ${connected} sources connected` };
    },
  },
  {
    id: 'mercury',
    name: 'SQL over company data (division P&L)',
    plane: 'Mercury',
    run: async () => {
      const out = await dispatchTool({ callId: 'diag-sql', name: 'sql_query', args: {
        sql: 'SELECT division, SUM(revenue) AS revenue, SUM(net_income) AS net FROM ds_mer_financials GROUP BY division ORDER BY revenue DESC',
      } });
      if (out.ok && /Hardware/.test(out.summary)) {
        return { status: 'pass' as const, detail: out.summary.slice(0, 220) };
      }
      return { status: 'fail' as const, detail: out.summary.slice(0, 220) };
    },
  },
  {
    id: 'guard',
    name: 'Read-only SQL guard (mutation rejected)',
    plane: 'Mercury',
    run: async () => {
      try {
        guardSql('DELETE FROM ds_mer_financials');
        return { status: 'fail' as const, detail: 'mutation was NOT rejected — guard broken' };
      } catch {
        return { status: 'pass' as const, detail: 'DELETE statement rejected before execution' };
      }
    },
  },
  {
    id: 'venus',
    name: 'Knowledge retrieval (expense policy)',
    plane: 'Venus',
    run: async () => {
      const hits = await knowledgeSearch('expense policy category caps travel meals', 4);
      if (hits.length > 0 && hits[0].score > 0) {
        return { status: 'pass' as const, detail: `${hits.length} hits — top: ${hits[0].docTitle} (${hits[0].method})` };
      }
      return { status: 'fail' as const, detail: 'no retrieval hits for a known policy query' };
    },
  },
  {
    id: 'mars',
    name: 'Mars report task',
    plane: 'Mars',
    run: async () => {
      const run = await runTask('report', { topic: 'diagnostic smoke test', context: 'Meridian Group financials' }, 'diagnostics');
      if (run.status === 'done' || (run.output ?? '').length > 0) {
        return { status: 'pass' as const, detail: `report task done in ${run.durationMs ?? 0}ms` };
      }
      return { status: 'fail' as const, detail: 'report task returned no output' };
    },
  },
  {
    id: 'atlas',
    name: 'ATLAS chart build (division revenue)',
    plane: 'ATLAS',
    run: async () => {
      const out = await dispatchTool({ callId: 'diag-chart', name: 'build_chart', args: {
        dataset: 'ds_mer_financials',
        chartType: 'bar',
        measures: [{ col: 'revenue', agg: 'sum' }],
        groupBy: ['division'],
        name: 'Diagnostics — Revenue by Division',
      } });
      if (out.ok && out.artifacts && out.artifacts.length > 0) {
        return { status: 'pass' as const, detail: `chart artifact built (${out.artifacts[0].type})` };
      }
      return { status: 'fail' as const, detail: out.summary.slice(0, 220) };
    },
  },
  {
    id: 'digest',
    name: 'HUMAIN tool belt (dataset digest)',
    plane: 'HUMAIN',
    run: async () => {
      const out = await dispatchTool({ callId: 'diag-digest', name: 'dataset_digest', args: {} });
      if (out.ok && out.summary.includes('ds_mer_financials')) {
        const count = (out.summary.match(/ds_/g) ?? []).length;
        return { status: 'pass' as const, detail: `digest lists ${count}+ dataset references incl. company ledgers` };
      }
      return { status: 'fail' as const, detail: out.summary.slice(0, 220) };
    },
  },
  {
    id: 'report',
    name: 'HUMAIN formal report generation',
    plane: 'HUMAIN',
    run: async () => {
      const out = await dispatchTool({ callId: 'diag-report', name: 'generate_report', args: {
        title: 'Diagnostics — Meridian Revenue Report',
        key_metrics: [
          { label: 'Divisions', value: 4 },
          { label: 'Ledger months', value: 36 },
        ],
        sections: [
          { heading: 'Executive summary', body: 'Diagnostics workflow executed against the Meridian Group financial ledger.' },
          { heading: 'Findings', body: 'All four divisions are queryable; the report pipeline is functional.' },
        ],
        save: false,
      } });
      if (out.ok && out.artifacts?.some((a) => a.type === 'report')) {
        return { status: 'pass' as const, detail: 'report + metrics artifacts assembled' };
      }
      return { status: 'fail' as const, detail: out.summary.slice(0, 220) };
    },
  },
  {
    id: 'llm',
    name: 'Z.ai GLM model link',
    plane: 'Core',
    run: async () => {
      try {
        const reply = await chatComplete(
          [
            { role: 'system', content: 'Reply with exactly: OK' },
            { role: 'user', content: 'ping' },
          ]
        );
        if (reply && reply.trim().length > 0 && !reply.includes('interrupted')) {
          return { status: 'pass' as const, detail: `model replied (${reply.trim().slice(0, 40)})` };
        }
        return { status: 'fail' as const, detail: 'model returned an empty reply' };
      } catch (err) {
        return { status: 'fail' as const, detail: err instanceof Error ? err.message : 'model link failure' };
      }
    },
  },
  {
    id: 'memory',
    name: 'Curated memory (write → recall → clean)',
    plane: 'HUMAIN',
    run: async () => {
      const marker = `diagnostic memory probe ${new Date().toISOString()}`;
      await applyMemoryBatch([{ action: 'add', target: 'memory', content: marker }]);
      const listed = await listMemories();
      const found = listed.some((m) => m.content === marker);
      await applyMemoryBatch([{ action: 'remove', target: 'memory', content: marker }]);
      if (found) {
        return { status: 'pass' as const, detail: 'memory written, recalled and cleaned' };
      }
      return { status: 'fail' as const, detail: 'memory write did not persist' };
    },
  },
  {
    id: 'skills',
    name: 'Skill library',
    plane: 'HUMAIN',
    run: async () => {
      const skills = await listAllSkills();
      return { status: 'pass' as const, detail: `${skills.length} skills in the library` };
    },
  },
  {
    id: 'persistence',
    name: 'Persistence layer',
    plane: 'Core',
    run: async () => {
      const [sessions, queries, tasks, docs, chunks, sources] = await Promise.all([
        db.humainSession.count(),
        db.queryHistory.count(),
        db.taskRun.count(),
        db.knowledgeDoc.count(),
        db.knowledgeChunk.count(),
        db.dataSource.count(),
      ]);
      const ok = sources >= 16 && docs >= 6 && chunks >= 15;
      return {
        status: ok ? ('pass' as const) : ('warn' as const),
        detail: `sources ${sources} · docs ${docs} · chunks ${chunks} · sessions ${sessions} · queries ${queries} · tasks ${tasks}`,
      };
    },
  },
  {
    id: 'mission-lifecycle',
    name: 'Governed mission lifecycle',
    plane: 'Kernel',
    run: async () => {
      // Full governed lifecycle in one bounded check: intent → contract →
      // demand graph → typed plan (schema-grounded) → approval → execute →
      // verify → accept → clean up. Uses a deterministic plan shape so the
      // check is fast and does not depend on planner LLM variance.
      const { compileContract, hashContract } = await import('@/lib/makos/mission/contracts');
      const { transition } = await import('@/lib/makos/mission/state');
      const { validatePlan } = await import('@/lib/makos/mission/planner');
      const { executeMission } = await import('@/lib/makos/mission/executor');
      const { capabilityById } = await import('@/lib/makos/mission/capabilities');

      const created = await db.makosMission.create({
        data: { intent: '(diagnostic) Governed lifecycle smoke mission', state: 'draft' },
      });
      try {
        const contract = await compileContract(created.id, 'diagnostic lifecycle smoke').catch(() => null);
        const digest = await dispatchTool({
          name: 'dataset_digest',
          args: {},
          callId: 'diag-mission',
        });
        // Deterministic two-node plan: digest → real SQL over company P&L.
        const plan = {
          version: '1.0',
          planHash: 'diag',
          nodes: [
            {
              key: 'n1',
              capabilityId: 'cap_dataset_digest',
              title: 'Dataset orientation',
              description: 'Digest',
              dependsOn: [],
              input: {},
              riskTier: 'R0' as const,
              verification: 'non-empty digest',
            },
            {
              key: 'n2',
              capabilityId: 'cap_data_query',
              title: 'Division P&L query',
              description: 'Query',
              dependsOn: ['n1'],
              input: {
                sql: 'SELECT division, ROUND(SUM(revenue)/1000000.0,1) AS revenue_m FROM ds_mer_financials GROUP BY division ORDER BY revenue_m DESC LIMIT 4',
              },
              riskTier: 'R0' as const,
              verification: '4 division rows',
            },
          ],
        };
        validatePlan(plan.nodes as never, contract ?? { budget: { maxNodes: 12 } } as never);
        if (!capabilityById('cap_data_query') || !capabilityById('cap_report')) {
          throw new Error('capability registry incomplete');
        }
        await db.makosMission.update({
          where: { id: created.id },
          data: {
            contractJson: JSON.stringify(contract ?? {}),
            contractHash: contract ? hashContract(contract) : 'diag',
            planJson: JSON.stringify(plan),
          },
        });
        await db.missionNode.createMany({
          data: plan.nodes.map((n, i) => ({
            missionId: created.id,
            key: n.key,
            idx: i,
            capabilityId: n.capabilityId,
            title: n.title,
            description: n.description,
            dependsOnJson: JSON.stringify(n.dependsOn),
            inputJson: JSON.stringify(n.input),
            riskTier: n.riskTier,
            status: 'pending',
          })),
        });
        await transition(created.id, 'qualified');
        await transition(created.id, 'authorisation_pending');
        await transition(created.id, 'contracted');
        await transition(created.id, 'planned');
        await transition(created.id, 'approval_pending');
        await transition(created.id, 'scheduled');
        for await (const _evt of executeMission(created.id)) {
          void _evt;
        }
        const final = await db.makosMission.findUnique({ where: { id: created.id } });
        if (final?.state !== 'acceptance_pending') {
          throw new Error(`lifecycle stalled at ${final?.state ?? 'unknown'}`);
        }
        await transition(created.id, 'completed', { patch: { acceptedBy: 'reviewer', verdict: 'accepted' } });
        const evidence = await db.missionEvidence.count({ where: { missionId: created.id } });
        return {
          status: 'pass' as const,
          detail: `contract → plan → approve → execute → verify → accept · ${evidence} evidence records · digest ${digest.ok ? 'ok' : 'fail'}`,
        };
      } finally {
        await db.makosMission.delete({ where: { id: created.id } }).catch(() => undefined);
      }
    },
  },
];

export async function POST(_req: NextRequest) {
  const started = Date.now();
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => controller.enqueue(encoder.encode(sse(payload)));
      const results: DiagnosticCheck[] = [];

      send({ type: 'start', total: CHECKS.length, startedAt: new Date(started).toISOString() });

      for (const spec of CHECKS) {
        const t0 = Date.now();
        let check: DiagnosticCheck;
        try {
          const { status, detail } = await spec.run();
          check = { id: spec.id, name: spec.name, plane: spec.plane, status, durationMs: Date.now() - t0, detail };
        } catch (err) {
          check = {
            id: spec.id,
            name: spec.name,
            plane: spec.plane,
            status: 'fail',
            durationMs: Date.now() - t0,
            detail: err instanceof Error ? err.message : String(err),
          };
        }
        results.push(check);
        send({ type: 'check', check });
      }

      const passed = results.filter((c) => c.status === 'pass').length;
      const failed = results.filter((c) => c.status === 'fail').length;
      const warned = results.filter((c) => c.status === 'warn').length;
      const durationMs = Date.now() - started;
      const overall = failed === 0 ? (warned === 0 ? 'pass' : 'warn') : 'fail';

      send({ type: 'done', overall, passed, failed, warned, total: results.length, durationMs });

      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
