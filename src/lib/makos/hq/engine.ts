/**
 * MAKOS AI HQ — heartbeat executor + Memory Core (v0.9).
 *
 * Paperclip's core loop, stitched onto the MAKOS runtime — now with
 * LONG-TERM TASK RESILIENCE: a task is checked out atomically, the
 * assigned employee wakes, plans with real tools in a strict JSON
 * protocol, and everything is metered and recorded — steps, tokens,
 * cost, activity.
 *
 * Memory Core checkpointing: for long tasks (totalSteps > 0) the ENTIRE
 * working state is persisted after EVERY step. If the AI dies at step 44
 * of 50 — crash, budget, protocol break, offboarding — the system hands
 * the task to a NEW AI from exactly step 44, with the full transcript,
 * findings and artifacts intact. Zero loss. Agents keep doing good.
 */
import { db } from '@/lib/db';
import { chatJSONWithRaw, getLastLlmError } from '../core/llm';
import { localChatJSON, localLaneStatus } from '../core/llm-local';
import { connectionChatJSON, resolveAdapterLane } from './providers';
import { adapterMeta } from './adapters';
import { executeToolStep, toolSpecForModel } from './tools';
import {
  DEFAULT_PERMISSIONS,
  type HqPermissions,
  type HqRunView,
  type HqStep,
  type HqCheckpointState,
} from './types';
import { writeMemory } from '../core/memory';

const MAX_STEPS = 8;          // short-task step budget per run
const RUN_STEPS = 6;          // long-task steps per heartbeat run (checkpoint cadence)
const CENTS_PER_TOKEN = 0.00006; // rough GLM cost: $0.0006 / 1K tokens

interface EngineDecision {
  thought?: string;
  action?: string;
  tool?: string;
  args?: Record<string, unknown>;
  result?: string;
}

function parsePermissions(raw: string): HqPermissions {
  try {
    const parsed = JSON.parse(raw) as Partial<HqPermissions>;
    return { ...DEFAULT_PERMISSIONS, ...parsed };
  } catch {
    return { ...DEFAULT_PERMISSIONS };
  }
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/* ── Memory Core: checkpoint state helpers ────────────────────────────── */

function emptyCheckpoint(): HqCheckpointState {
  return { transcript: [], steps: [], findings: [], artifactIds: [], stepCursor: 0 };
}

export function parseCheckpoint(stateJson: string): HqCheckpointState {
  try {
    const parsed = JSON.parse(stateJson) as Partial<HqCheckpointState>;
    return {
      transcript: Array.isArray(parsed.transcript) ? parsed.transcript : [],
      steps: Array.isArray(parsed.steps) ? parsed.steps : [],
      findings: Array.isArray(parsed.findings) ? parsed.findings : [],
      artifactIds: Array.isArray(parsed.artifactIds) ? parsed.artifactIds : [],
      stepCursor: typeof parsed.stepCursor === 'number' ? parsed.stepCursor : 0,
    };
  } catch {
    return emptyCheckpoint();
  }
}

/** Persist the working state atomically after EVERY step — crash-safe. */
async function saveCheckpoint(taskId: string, state: HqCheckpointState, progressStep: number) {
  const now = new Date();
  state.updatedAt = now.toISOString();
  await db.hqTask.update({
    where: { id: taskId },
    data: {
      stateJson: JSON.stringify(state),
      progressStep,
      lastCheckpointAt: now,
    },
  });
}

/** Also register the checkpoint in the cross-plane hippocampus so any
 *  agent can RECALL that this task has durable state mid-flight. */
async function writeCheckpointMemory(task: { id: string; title: string }, state: HqCheckpointState, progress: number, total: number) {
  try {
    const { ensureBooted } = await import('../bootstrap');
    const boot = await ensureBooted();
    await writeMemory({
      threadId: `hq-task:${task.id}`,
      workspaceId: boot.workspaceId,
      plane: 'agents',
      entryType: 'checkpoint',
      content: `Long task "${task.title}" checkpointed at step ${progress}/${total}. ${state.findings.length} finding(s) so far, ${state.steps.length} tool step(s) executed, ${state.artifactIds.length} artifact(s). A new AI can resume from step ${progress} without loss.`,
      importance: 0.8,
      metadata: { taskId: task.id, progressStep: progress, totalSteps: total },
    });
  } catch {
    /* memory must never break the run */
  }
}

/* ─────────────────────────── execution ─────────────────────────── */

export interface ExecuteOptions {
  taskId: string;
  employeeId?: string;
  trigger?: 'manual' | 'heartbeat' | 'routine' | 'delegation' | 'resume';
}

export interface ExecuteResult {
  run: HqRunView;
}

function toRunView(
  run: {
    id: string; taskId: string; employeeId: string; status: string; trigger: string;
    stepsJson: string; result: string; model: string; costCents: number; tokensUsed: number;
    fromStep: number; startedAt: Date; finishedAt: Date | null;
  },
  taskTitle: string,
  employee: { name: string; avatarColor: string }
): HqRunView {
  return {
    id: run.id,
    taskId: run.taskId,
    taskTitle,
    employeeId: run.employeeId,
    employeeName: employee.name,
    employeeColor: employee.avatarColor,
    status: run.status,
    trigger: run.trigger,
    steps: (JSON.parse(run.stepsJson || '[]') as HqStep[]).map((st) => ({
      ...st,
      args: typeof st.args === 'string' ? (JSON.parse(st.args) as Record<string, unknown>) : st.args,
    })),
    result: run.result,
    model: run.model,
    costCents: run.costCents,
    tokensUsed: run.tokensUsed,
    fromStep: run.fromStep,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
  };
}

export async function executeTask(opts: ExecuteOptions): Promise<ExecuteResult> {
  /* ── 1. load the work ─────────────────────────────── */
  const task = await db.hqTask.findUnique({
    where: { id: opts.taskId },
    include: { assignee: true, goal: true },
  });
  if (!task) throw new Error('Task not found.');
  if (['done'].includes(task.status)) throw new Error('Task is already done.');

  const employee =
    opts.employeeId
      ? await db.hqEmployee.findUnique({ where: { id: opts.employeeId } })
      : task.assignee;
  if (!employee) throw new Error('No assignee — hire or assign an employee first.');
  if (employee.status === 'offboarded') throw new Error('Employee is offboarded.');
  if (employee.status === 'paused') throw new Error('Employee is paused — resume them first.');

  const isLongTask = task.totalSteps > 0;
  const resuming = opts.trigger === 'resume' || (isLongTask && task.progressStep > 0);

  // A take-over: the operator hands an interrupted task to a NEW employee.
  if (resuming && employee.id !== task.assigneeId) {
    await db.hqTask.update({
      where: { id: task.id },
      data: { assigneeId: employee.id, resumeCount: { increment: 1 } },
    });
  } else if (opts.trigger === 'resume' && isLongTask) {
    await db.hqTask.update({
      where: { id: task.id },
      data: { resumeCount: { increment: 1 } },
    });
  }

  /* ── 2. budget gate ───────────────────────────────── */
  if (employee.budgetCents > 0 && employee.spentCents >= employee.budgetCents) {
    throw new Error(`Budget exhausted for ${employee.name} ($${(employee.budgetCents / 100).toFixed(2)} cap). Raise the budget to continue.`);
  }

  /* ── 3. atomic checkout (execution lock) ──────────── */
  const claimed = await db.hqTask.updateMany({
    where: { id: task.id, lockedAt: null },
    data: { status: 'active', lockedAt: new Date() },
  });
  if (claimed.count === 0) {
    throw new Error('Task is already checked out by another run.');
  }

  const adapter = adapterMeta(employee.adapter);
  const permissions = parsePermissions(employee.permissionsJson);

  // Load the durable checkpoint (Memory Core) — resumable by ANY employee.
  const checkpoint = parseCheckpoint(task.stateJson);
  const fromStep = isLongTask ? checkpoint.stepCursor : 0;

  const run = await db.hqRun.create({
    data: {
      taskId: task.id,
      employeeId: employee.id,
      status: 'running',
      trigger: opts.trigger ?? 'manual',
      model: employee.model,
      fromStep,
    },
  });
  await db.hqActivity.create({
    data: {
      kind: 'run',
      actor: employee.name,
      color: employee.avatarColor,
      message: isLongTask
        ? resuming
          ? `Resumed "${task.title}" from step ${fromStep}/${task.totalSteps}.`
          : `Heartbeat — started long task "${task.title}" (${task.totalSteps} steps).`
        : `Heartbeat — started "${task.title}".`,
      taskId: task.id,
      runId: run.id,
    },
  });

  /* ── 4. build the work context ────────────────────── */
  const goalContext = task.goal
    ? `Company goal: "${task.goal.title}"${task.goal.metric ? ` (metric: ${task.goal.metric}, ${task.goal.current}/${task.goal.target})` : ''}. Your work advances this goal.`
    : 'No linked company goal.';

  const stepBudget = isLongTask
    ? Math.min(RUN_STEPS, Math.max(1, task.totalSteps - fromStep))
    : MAX_STEPS;

  const systemPrompt = [
    `You are ${employee.name}, ${employee.title} at MAKOS AI HQ (adapter: ${adapter.label}).`,
    employee.persona || adapter.defaultPersona,
    goalContext,
    '',
    'TOOLS AVAILABLE (permission-gated, all real):',
    toolSpecForModel(permissions),
    '',
    isLongTask
      ? [
          'LONG TASK PROTOCOL — this is a multi-step mission with durable checkpoints:',
          `- Total steps for the full task: ${task.totalSteps}. You are starting at step ${fromStep + 1}.`,
          `- This heartbeat covers up to ${stepBudget} step(s). Your checkpoint saves automatically after every step.`,
          resuming
            ? `- You are RESUMING from a previous employee's checkpoint at step ${fromStep}. Prior transcript and findings are included below — continue seamlessly, do not redo completed steps.`
            : '',
          '- Each tool call = one step. Work step by step toward the objective.',
          "- COMPLETION CONTRACT: your final result MUST begin with the exact words 'MISSION COMPLETE' if and only if the whole mission is finished. Anything else is treated as a handoff note and the task stays resumable.",
          isLongTask && task.totalSteps - fromStep > stepBudget
            ? `- When this heartbeat's step budget runs out you will be checkpointed and a future heartbeat resumes from there — leave clean notes for your successor.`
            : '',
          '- When the whole mission is complete, respond with the final JSON.',
        ].filter(Boolean).join('\n')
      : 'WORK PROTOCOL — respond with ONE JSON object, nothing else:',
    '',
    'Respond with ONE JSON object, nothing else:',
    '{"thought": "one line of reasoning", "action": "tool", "tool": "<tool_id>", "args": { ... }}',
    'or when the work is complete:',
    '{"thought": "wrap-up", "action": "final", "result": "crisp operator-ready markdown summary of what you did and found"}',
    '',
    'Rules: use tools for real facts (never invent output); be concise; finish with a clear result.',
  ].join('\n');

  const convo: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemPrompt },
  ];

  // Resume context: rebuild the transcript from the checkpoint (no loss).
  if (resuming && checkpoint.transcript.length > 0) {
    for (const msg of checkpoint.transcript.slice(-24)) {
      convo.push({ role: msg.role, content: msg.content });
    }
    if (checkpoint.findings.length > 0) {
      convo.push({
        role: 'user',
        content: `CHECKPOINT RECOVERY — accumulated findings from steps 1..${fromStep}:\n${checkpoint.findings
          .map((f, i) => `${i + 1}. ${f}`)
          .join('\n')}`,
      });
    }
    convo.push({
      role: 'user',
      content: `Resume now from step ${fromStep + 1} of ${task.totalSteps}. Continue the mission — next JSON object:`,
    });
  } else {
    convo.push({
      role: 'user',
      content: [
        `TASK: ${task.title}`,
        task.description || '(no description provided)',
        '',
        'Begin. First JSON object:',
      ].join('\n'),
    });
  }

  /* ── 5. the tool loop — checkpoint after every step ── */
  // Lane priority: (1) a live provider connection the operator configured
  // for this employee's vendor — real end-to-end execution on their account;
  // (2) the operator's local runtime (Ollama / LM Studio / vLLM) when online;
  // (3) the stitched house gateway.
  const [lane, providerLane] = await Promise.all([
    localLaneStatus(employee.adapter).catch(() => ({
      useLocal: false,
      note: 'gateway execution',
      status: null,
    })),
    resolveAdapterLane(employee.adapter).catch(() => ({ conn: null, providerId: 'zai' })),
  ]);
  /** The house lane with prose salvage: a model that answers in plain text
   * still completes its work — the prose becomes the final result. */
  const decideWithSalvage = async (): Promise<{
    decision: EngineDecision | null;
    salvage: string;
  }> => {
    if (providerLane.conn) {
      const viaProvider = await connectionChatJSON<EngineDecision>(providerLane.conn, convo);
      if (viaProvider !== null) return { decision: viaProvider, salvage: '' };
    }
    if (lane.useLocal) {
      const viaLocal = await localChatJSON<EngineDecision>(convo, employee.model);
      if (viaLocal !== null) return { decision: viaLocal, salvage: '' };
      return { decision: null, salvage: '' };
    }
    const { parsed, raw } = await chatJSONWithRaw<EngineDecision>(convo, { maxAttempts: 3 });
    if (parsed !== null) return { decision: parsed, salvage: '' };
    // Salvage: strip protocol chatter; if real prose remains, that IS the
    // employee's answer — treat it as the final action.
    const prose = raw
      .replace(/```[\s\S]*?```/g, '')
      .replace(/\{"action"[\s\S]*?\}/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4000);
    if (prose.length >= 20) {
      return { decision: { action: 'final', result: prose }, salvage: prose };
    }
    return { decision: null, salvage: '' };
  };

  const steps: HqStep[] = [];
  const state: HqCheckpointState = isLongTask
    ? { ...checkpoint, transcript: [...checkpoint.transcript], steps: [...checkpoint.steps], findings: [...checkpoint.findings], artifactIds: [...checkpoint.artifactIds] }
    : emptyCheckpoint();
  let tokensUsed = 0;
  let finalResult = '';
  let failure = '';
  let interrupted = false;

  // Track the transcript for checkpointing (skip the system prompt).
  const trackTranscript = (msg: { role: 'user' | 'assistant'; content: string }) => {
    if (isLongTask) state.transcript.push(msg);
  };

  try {
    let executed = 0;
    for (let step = 0; step < stepBudget; step++) {
      const isLast = step === stepBudget - 1;
      const remaining = isLongTask ? task.totalSteps - (fromStep + executed) : 0;

      if (isLast) {
        if (isLongTask && remaining > 0) {
          convo.push({
            role: 'user',
            content:
              `HEARTBEAT STEP BUDGET REACHED — you are being checkpointed at step ${fromStep + executed}/${task.totalSteps}. ` +
              'Respond with {"action":"final","result":"HANDOFF: <one-line state summary + what the next heartbeat should do>"}. Never write MISSION COMPLETE unless every step is done.',
          });
        } else {
          convo.push({
            role: 'user',
            content:
              'STEP BUDGET REACHED — no more tool calls allowed. Respond NOW with {"action":"final","result":"operator-ready markdown summary of what you did, found, and produced"}.',
          });
        }
      }

      tokensUsed += estimateTokens(convo.map((m) => m.content).join(''));
      const { decision, salvage } = await decideWithSalvage();
      convo.push({
        role: 'assistant',
        content: JSON.stringify(decision ?? {}),
      });
      trackTranscript({ role: 'assistant', content: JSON.stringify(decision ?? {}) });
      tokensUsed += 40;

      if (!decision || typeof decision !== 'object') {
        // When the gateway is rate-limited the protocol can't complete — the
        // work stays resumable, and the operator is told the real cause.
        const rateLimited = /429|too many requests/i.test(
          `${salvage || ''} ${getLastLlmError() ?? ''}`
        );
        failure = rateLimited
          ? 'The model gateway is rate-limited right now. The work is safe — run again in a moment, or connect your own provider lane in Models for dedicated capacity.'
          : 'The model broke the JSON protocol repeatedly.';
        break;
      }

      if (decision.action === 'final' || decision.action === 'done') {
        finalResult =
          (typeof decision.result === 'string' && decision.result.trim()) ||
          (typeof decision.thought === 'string' && decision.thought.trim()) ||
          'Task completed.';
        if (isLongTask) {
          // The completion contract: only an explicit MISSION COMPLETE closes
          // a long task. Anything else is a handoff note — checkpointed and
          // resumable, never marked done at step N < M.
          const missionComplete =
            /^mission complete/i.test(finalResult.trim()) ||
            state.stepCursor >= task.totalSteps ||
            fromStep + executed >= task.totalSteps;
          if (!missionComplete) interrupted = true;
          // Advance the cursor and persist the checkpoint.
          state.stepCursor = Math.min(task.totalSteps, fromStep + executed);
          await saveCheckpoint(task.id, state, state.stepCursor);
        }
        break;
      }

      if (decision.action === 'tool' && decision.tool) {
        const toolId = String(decision.tool);
        const args =
          decision.args && typeof decision.args === 'object'
            ? (decision.args as Record<string, unknown>)
            : {};
        const trace = await executeToolStep(
          toolId,
          args,
          { employeeId: employee.id, employeeName: employee.name, taskId: task.id, permissions },
          executed
        );
        steps.push(trace);
        if (isLongTask) {
          state.steps.push(trace);
          if (trace.summary) state.findings.push(`${trace.toolLabel}: ${trace.summary}`);
          if (trace.artifactId) state.artifactIds.push(trace.artifactId);
        }
        executed++;

        const toolMsg = [
          `TOOL RESULT (${trace.ok ? 'ok' : 'ERROR'}) from ${toolId}: ${trace.summary}`,
          trace.detail ? `\n${trace.detail}` : '',
          '\nContinue. Respond with the next JSON object (tool or final).',
        ]
          .filter((l) => l !== '')
          .join('\n');
        convo.push({ role: 'user', content: toolMsg });
        trackTranscript({ role: 'user', content: toolMsg });

        // ── CHECKPOINT: persist after EVERY step (crash-safe) ──
        if (isLongTask) {
          state.stepCursor = fromStep + executed;
          await saveCheckpoint(task.id, state, state.stepCursor);
        }
      } else {
        const nudge =
          'Invalid action. Respond with {"action":"tool","tool":"<id>","args":{...}} or {"action":"final","result":"..."}.';
        convo.push({ role: 'user', content: nudge });
        trackTranscript({ role: 'user', content: nudge });
      }
    }

    // Long task that exhausted this heartbeat's budget without a final:
    // checkpoint and mark interrupted — resumable by any employee, no loss.
    if (isLongTask && !finalResult && !failure && executed >= stepBudget) {
      interrupted = true;
      state.stepCursor = fromStep + executed;
      await saveCheckpoint(task.id, state, state.stepCursor);
      await writeCheckpointMemory(task, state, state.stepCursor, task.totalSteps);
      finalResult =
        `Checkpoint saved at step ${state.stepCursor}/${task.totalSteps} — ` +
        `${state.stepCursor < task.totalSteps ? 'ready to resume from step ' + (state.stepCursor + 1) : 'mission steps complete'}. ` +
        `Findings so far: ${state.findings.length}; artifacts: ${state.artifactIds.length}.`;
    }
  } catch (err) {
    failure = err instanceof Error ? err.message : 'Executor crashed.';
    // CRASH SAFETY: even on a mid-run exception the checkpoint survives —
    // the state was persisted after every completed step.
    if (isLongTask && state.stepCursor > 0) {
      interrupted = true;
      failure = ''; // a crash on a long task is an interruption, not a failure
      await saveCheckpoint(task.id, state, state.stepCursor);
      await writeCheckpointMemory(task, state, state.stepCursor, task.totalSteps);
      finalResult =
        `Executor interrupted at step ${state.stepCursor}/${task.totalSteps} — checkpoint preserved. ` +
        `A new AI can resume from step ${state.stepCursor} without loss.`;
    }
  }

  if (!finalResult && !failure && steps.length > 0) {
    const traceLines = steps
      .map((st) => `${st.ok ? '-' : '!'} ${st.toolLabel}: ${st.summary}`)
      .join('\n');
    finalResult = `Step budget reached. Work performed this run:\n\n${traceLines}`;
  }

  if (!finalResult && !failure) {
    failure = 'The run ended without a final result.';
  }

  // Long-task HANDOFF wrap-ups (and any interrupted long task) become
  // 'interrupted' with the checkpoint preserved — never 'review'.
  if (isLongTask && interrupted && finalResult && !failure) {
    await writeCheckpointMemory(task, state, state.stepCursor, task.totalSteps);
  }

  /* ── 6. meter & persist ───────────────────────────── */
  const costCents = Math.max(1, Math.round(tokensUsed * CENTS_PER_TOKEN));
  const status = failure ? 'failed' : interrupted ? 'interrupted' : 'succeeded';
  const finishedAt = new Date();

  const updatedRun = await db.hqRun.update({
    where: { id: run.id },
    data: {
      status,
      stepsJson: JSON.stringify(steps),
      result: finalResult || failure,
      tokensUsed,
      costCents,
      finishedAt,
    },
  });

  await db.hqTask.update({
    where: { id: task.id },
    data: {
      status: failure ? 'queued' : interrupted ? 'interrupted' : 'review',
      lockedAt: null,
      completedAt: failure ? null : finishedAt,
      costCents: { increment: costCents },
      tokensUsed: { increment: tokensUsed },
    },
  });

  await db.hqEmployee.update({
    where: { id: employee.id },
    data: {
      spentCents: { increment: costCents },
      tokensUsed: { increment: tokensUsed },
      ...(failure ? {} : { tasksDone: { increment: 1 } }),
      ...(failure ? { tasksFailed: { increment: 1 } } : {}),
      status: employee.status === 'active' ? 'active' : employee.status,
    },
  });

  await db.hqActivity.create({
    data: {
      kind: 'run',
      actor: employee.name,
      color: failure ? '#f43f5e' : interrupted ? '#fbbf24' : employee.avatarColor,
      message: failure
        ? `Run failed on "${task.title}" — ${failure}`
        : interrupted
          ? `Checkpoint on "${task.title}" — step ${state.stepCursor}/${task.totalSteps} saved, resumable.`
          : `Completed "${task.title}" with ${steps.length} tool call(s) · ${lane.note}.`,
      taskId: task.id,
      runId: run.id,
    },
  });

  return {
    run: toRunView(updatedRun, task.title, {
      name: employee.name,
      avatarColor: employee.avatarColor,
    }),
  };
}

/**
 * MEMORY CORE — resume an interrupted long task with (optionally) a NEW AI.
 * The checkpoint state (transcript, findings, artifacts, step cursor) loads
 * from the task row, so the next heartbeat continues from exactly step N
 * without loss. This is the "AI died at 44 of 50 → new AI starts at 44" path.
 */
export async function resumeTask(taskId: string, employeeId?: string): Promise<ExecuteResult> {
  const task = await db.hqTask.findUnique({ where: { id: taskId } });
  if (!task) throw new Error('Task not found.');
  if (task.status === 'done') throw new Error('Task is already done.');
  if (task.totalSteps <= 0) {
    // Short task — a plain re-execute.
    return executeTask({ taskId, employeeId, trigger: 'resume' });
  }
  const state = parseCheckpoint(task.stateJson);
  if (task.progressStep >= task.totalSteps && state.steps.length === 0) {
    throw new Error('Task is already at its final step — accept it instead.');
  }
  return executeTask({
    taskId,
    employeeId: employeeId ?? task.assigneeId ?? undefined,
    trigger: 'resume',
  });
}

/** Mark a reviewed task as done (the human acceptance gate). */
export async function acceptTask(taskId: string): Promise<void> {
  const task = await db.hqTask.update({
    where: { id: taskId },
    data: { status: 'done', completedAt: new Date() },
  });
  if (task.goalId) {
    await db.hqGoal
      .update({
        where: { id: task.goalId },
        data: { current: { increment: 10 } },
      })
      .catch(() => undefined);
  }
  await db.hqActivity.create({
    data: {
      kind: 'task',
      actor: 'operator',
      color: '#10b981',
      message: `Accepted "${task.title}" — moved to done.`,
      taskId: task.id,
    },
  });
}

/** Force-checkpoint an active task (operator safety action). */
export async function forceCheckpoint(taskId: string): Promise<{ stepCursor: number }> {
  const task = await db.hqTask.findUnique({ where: { id: taskId } });
  if (!task) throw new Error('Task not found.');
  const state = parseCheckpoint(task.stateJson);
  await db.hqTask.update({
    where: { id: taskId },
    data: {
      status: 'interrupted',
      lockedAt: null,
      lastCheckpointAt: new Date(),
    },
  });
  await db.hqActivity.create({
    data: {
      kind: 'task',
      actor: 'operator',
      color: '#fbbf24',
      message: `Force-checkpointed "${task.title}" at step ${state.stepCursor}/${task.totalSteps || '?'}.`,
      taskId,
    },
  });
  return { stepCursor: state.stepCursor };
}
