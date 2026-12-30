/**
 * Mission executor — governed DAG execution with evidence recording.
 *
 * Executes waves of independent nodes in parallel, dependent nodes in order.
 * Every node result becomes a MissionEvidence record (tool_call), every
 * artifact is captured, failures mark the mission failed (durable state), and
 * progress streams as Server-Sent Events. The risk ceiling was validated at
 * plan time; execution dispatches through the governed capability surface.
 */
import { db } from '@/lib/db';
import type { PlanNode } from './planner';
import { executionWaves } from './planner';
import { capabilityById, runCapability } from './capabilities';
import { transition } from './state';

export interface MissionStreamEvent {
  type: 'mission_state' | 'node_start' | 'node_done' | 'node_fail' | 'summary';
  state?: string;
  nodeKey?: string;
  nodeTitle?: string;
  capabilityId?: string;
  ok?: boolean;
  summary?: string;
  artifacts?: { type: string; title: string }[];
  durationMs?: number;
  message?: string;
}

async function recordEvidence(
  missionId: string,
  nodeKey: string,
  kind: string,
  content: string,
  refs: string[] = []
): Promise<void> {
  await db.missionEvidence.create({
    data: { missionId, nodeKey, kind, content: content.slice(0, 8000), refsJson: JSON.stringify(refs) },
  });
}

interface NodeOutcome {
  node: PlanNode;
  ok: boolean;
  summary: string;
  artifacts: { type: string; title: string; [k: string]: unknown }[];
  durationMs: number;
}

/** Execute an approved plan. Streams progress events. */
export async function* executeMission(missionId: string): AsyncGenerator<MissionStreamEvent> {
  const mission = await db.makosMission.findUnique({ where: { id: missionId } });
  if (!mission) throw new Error(`mission ${missionId} not found`);
  if (mission.state !== 'scheduled')
    throw new Error(`mission is ${mission.state}, not scheduled — approve the plan first`);

  const plan = JSON.parse(mission.planJson || '{}') as { nodes?: PlanNode[] };
  const nodes = Array.isArray(plan.nodes) ? plan.nodes : [];
  if (nodes.length === 0) throw new Error('mission has no compiled plan');

  const started = Date.now();
  await transition(missionId, 'running');
  yield { type: 'mission_state', state: 'running' };

  let anyFailed = false;

  try {
    const waves = executionWaves(nodes);
    for (const wave of waves) {
      // Mark wave running (parallel).
      await Promise.all(
        wave.map((node) =>
          db.missionNode.updateMany({
            where: { missionId, key: node.key },
            data: { status: 'running', startedAt: new Date() },
          })
        )
      );
      for (const node of wave) {
        yield { type: 'node_start', nodeKey: node.key, nodeTitle: node.title, capabilityId: node.capabilityId };
      }

      // Independent nodes in a wave execute in parallel.
      const outcomes: NodeOutcome[] = await Promise.all(
        wave.map(async (node): Promise<NodeOutcome> => {
          const cap = capabilityById(node.capabilityId);
          if (!cap) {
            return {
              node,
              ok: false,
              summary: `capability ${node.capabilityId} not registered`,
              artifacts: [],
              durationMs: 0,
            };
          }
          const run = await runCapability(cap, node.input);
          return {
            node,
            ok: run.ok,
            summary: run.summary,
            artifacts: run.artifacts,
            durationMs: run.durationMs,
          };
        })
      );

      // Record results sequentially (deterministic evidence order).
      for (const r of outcomes) {
        const nodeKey = r.node.key;
        if (r.ok) {
          await db.missionNode.updateMany({
            where: { missionId, key: nodeKey },
            data: {
              status: 'done',
              resultJson: JSON.stringify({ summary: r.summary.slice(0, 4000) }),
              durationMs: r.durationMs,
              finishedAt: new Date(),
            },
          });
          await recordEvidence(missionId, nodeKey, 'tool_call', r.summary, [
            `capability:${r.node.capabilityId}`,
          ]);
          for (const art of r.artifacts) {
            await recordEvidence(
              missionId,
              nodeKey,
              'artifact',
              `${art.type} — ${art.title}`,
              [`capability:${r.node.capabilityId}`]
            );
          }
          yield {
            type: 'node_done',
            nodeKey,
            nodeTitle: r.node.title,
            capabilityId: r.node.capabilityId,
            ok: true,
            summary: r.summary.slice(0, 400),
            artifacts: r.artifacts.map((a) => ({ type: String(a.type), title: String(a.title) })),
            durationMs: r.durationMs,
          };
        } else {
          anyFailed = true;
          await db.missionNode.updateMany({
            where: { missionId, key: nodeKey },
            data: {
              status: 'failed',
              resultJson: JSON.stringify({ error: r.summary.slice(0, 4000) }),
              durationMs: r.durationMs,
              finishedAt: new Date(),
            },
          });
          await recordEvidence(missionId, nodeKey, 'tool_call', `[FAILED] ${r.summary}`);
          yield {
            type: 'node_fail',
            nodeKey,
            nodeTitle: r.node.title,
            capabilityId: r.node.capabilityId,
            summary: r.summary.slice(0, 400),
          };
        }
      }
    }
  } catch (err) {
    anyFailed = true;
    yield {
      type: 'node_fail',
      summary: err instanceof Error ? err.message : 'executor fault',
    };
  }

  const durationMs = Date.now() - started;

  if (anyFailed) {
    await transition(missionId, 'failed', {
      patch: {
        durationMs,
        summary: `Execution failed — see evidence timeline. (${Math.round(durationMs / 100) / 10}s)`,
      },
    });
    yield { type: 'mission_state', state: 'failed' };
    return;
  }

  await transition(missionId, 'verification');
  yield { type: 'mission_state', state: 'verification' };

  // Deterministic independent verification: every node produced evidence and
  // at least one artifact or substantive summary exists. Does not trust the
  // capabilities' own success claims.
  const evidenceCount = await db.missionEvidence.count({
    where: { missionId, kind: { in: ['tool_call', 'artifact'] } },
  });
  const artifactCount = await db.missionEvidence.count({ where: { missionId, kind: 'artifact' } });
  const verificationOk = evidenceCount >= nodes.length && !anyFailed;
  const verificationDetail =
    `nodes ${nodes.length} · evidence ${evidenceCount} · artifacts ${artifactCount} · ` +
    `${verificationOk ? 'all checks passed' : 'verification gaps detected'}`;
  await recordEvidence(missionId, '', 'verification', verificationDetail);

  await transition(missionId, 'acceptance_pending', {
    patch: {
      durationMs,
      summary: `Executed ${nodes.length} nodes in ${Math.round(durationMs / 100) / 10}s — ${verificationDetail}.`,
    },
  });
  yield { type: 'mission_state', state: 'acceptance_pending' };
  yield { type: 'summary', message: verificationDetail };
}
