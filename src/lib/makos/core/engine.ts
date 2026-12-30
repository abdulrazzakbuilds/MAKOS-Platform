// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/engine.ts — CoreEngine facade (Orchestration Plane heart).
// The the orchestration-plane AssistantEngine merged with the MAKOS mesh. ONE entry point:
//   route(message) → ExecutionPlan → execute(steps) → composed answer with
//   plane annotations, artifacts, citations, follow-ups + mesh side-effects.
// Streaming variant yields SSE deltas for the Command Center UI.
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { getMakosConfig } from './config';
import { kernelBus } from './events';
import { llmProxy } from './llm-proxy';
import { planeRegistry } from './registry';
import { buildRoutingContext, routeIntent } from './router';
import { parseSlashCommand } from './commands';
import {
  formatMemoryContext,
  loadThreadHistory,
  recallMemories,
  writeMemory,
} from './memory';
import {
  meshMercuryToMars,
  meshMercuryToVenus,
  meshMarsToVenus,
  recordMeshInMemory,
  type MeshOpResult,
} from './mesh';
import type {
  ArtifactPayload,
  Citation,
  ExecutionPlan,
  PlanStep,
} from './types';
import { mercuryEngine } from '../mercury/engine';
import { venusEngine } from '../venus/engine';
import { marsEngine } from '../mars/engine';
import { resultToCsv } from '../mercury/analytics';

export interface ChatTurnArgs {
  threadId: string;
  message: string;
  /** Streaming callback (SSE) — receives deltas + control frames */
  onDelta?: (delta: string) => void;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
  /** When true, a slash command forced the plan — routing is bypassed */
  forcedPlan?: ExecutionPlan;
}

export interface ChatTurnResult {
  messageId: string;
  /** DB id of the persisted user turn — the frontend needs it for edit-truncate. */
  userMessageId: string;
  content: string;
  plan: ExecutionPlan;
  citations: Citation[];
  artifacts: ArtifactPayload[];
  followUps: Array<{ text: string; plane: string }>;
  mesh: MeshOpResult[];
  model: string;
  latencyMs: number;
}

const CORE_SYSTEM_PROMPT = `You are MAKOS — a unified intelligence organism running on MAKOS (the Multi-Agent Knowledge Operating System), with four fused planes inherited from four legendary open-source systems:
- MERCURY (☿ Data Plane, the data-plane DNA): text-to-SQL analytics, schema intelligence, AWEL workflows
- VENUS (♀ Knowledge Plane, the knowledge-plane DNA): RAG over workspace documents with citations
- MARS (♂ Action Plane, the action-plane DNA): files, sandboxed code, browser, document/website generation
- CORE (◉ Orchestration, the orchestration-plane DNA): routing, cross-plane memory, multi-step execution

You are ONE entity — never speak of the planes as separate systems or teams. Use their outputs seamlessly. When tool results are provided, answer with specifics (numbers, citations, file paths). Be concise, quantitative, and action-oriented. Format in clean markdown.`;

/**
 * Persona overlay for assistant-bound threads (the orchestration-plane assistant DNA).
 * The bound assistant's system prompt, tool bindings, and retrieval config
 * are layered ON TOP of the core organism prompt — a persona lens, not a fork.
 */
function buildAssistantOverlay(
  assistant: { name: string; icon: string; description: string; systemPrompt: string; toolsJson: string; retrievalsJson: string; temperature: number }
): string {
  let tools: string[] = [];
  let retrievals: Array<{ topK?: number }> = [];
  try { tools = JSON.parse(assistant.toolsJson) as string[]; } catch { /* keep empty */ }
  try { retrievals = JSON.parse(assistant.retrievalsJson) as Array<{ topK?: number }>; } catch { /* keep empty */ }
  const lines = [
    '',
    '── ACTIVE PERSONA ──',
    `You are currently channeling the "${assistant.name}" persona (${assistant.icon}).`,
    assistant.description ? `Persona mission: ${assistant.description}` : '',
    '',
    'PERSONA SYSTEM PROMPT (takes precedence for tone, focus, and methodology):',
    assistant.systemPrompt,
  ];
  if (tools.length > 0) {
    lines.push('', `Persona tool bindings (prefer these capabilities when relevant): ${tools.join(', ')}`);
  }
  if (retrievals.length > 0) {
    lines.push(`Persona retrieval bindings: top-K = ${retrievals.map((r) => r.topK ?? 5).join(', ')} over workspace documents.`);
  }
  lines.push('', 'Stay in persona for the entire conversation while remaining the unified MAKOS organism underneath.');
  return lines.filter(Boolean).join('\n');
}

export class CoreEngine {
  /** Route a message to its execution plan (the two-stage intent router). */
  async route(threadId: string, message: string): Promise<ExecutionPlan> {
    const thread = await db.thread.findUnique({ where: { id: threadId } });
    if (!thread) throw new Error('Thread not found.');
    const ctx = await buildRoutingContext({
      threadId,
      workspaceId: thread.workspaceId,
      message,
    });
    return routeIntent(ctx);
  }

  /**
   * Build a forced plan from a slash command (the knowledge-plane slash_commands DNA).
   * Bypasses the intent router — the user explicitly pinned the capability.
   */
  async buildForcedPlan(threadId: string, message: string): Promise<ExecutionPlan | null> {
    const parsed = parseSlashCommand(message);
    if (!parsed.isCommand || !parsed.def) return null;
    const thread = await db.thread.findUnique({ where: { id: threadId } });
    if (!thread) throw new Error('Thread not found.');
    const ctx = await buildRoutingContext({
      threadId,
      workspaceId: thread.workspaceId,
      message: parsed.arg || message,
    });
    const def = parsed.def;
    const capability = def.capability;
    const input: Record<string, unknown> = { ...def.buildInput(parsed.arg) };
    // Bind default resources like the router does
    if (capability.startsWith('mercury') && ctx.defaultDatasourceId && !input.sourceId) {
      input.sourceId = ctx.defaultDatasourceId;
    }
    if (capability === 'mercury.query' && !input.sql) input.sql = parsed.arg;
    if (capability === 'mercury.analyze' && !input.question) input.question = parsed.arg || message;
    if (capability === 'mars.sandbox' && !input.code) input.code = parsed.arg;
    if (capability === 'mars.browser' && !input.url) input.url = parsed.arg;
    if (capability.startsWith('venus') && !input.message && capability === 'venus.chat') input.message = parsed.arg || message;

    const planId = `plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const plan: ExecutionPlan = {
      id: planId,
      threadId,
      primaryPlane: def.plane,
      confidence: 1,
      matchedKeywords: [def.command],
      usedLlmClassifier: false,
      parallel: false,
      rationale: `Slash command ${def.command} forced ${capability}`,
      steps: [
        {
          id: `${planId}_s1`,
          plane: def.plane,
          capability,
          label: `${def.glyph} ${def.command} · forced`,
          input,
          status: 'idle',
        },
      ],
      createdAt: new Date().toISOString(),
    };
    kernelBus.emit(
      'plan.created',
      { planId, primary: plan.primaryPlane, forced: def.command, steps: [capability] },
      { plane: 'core', threadId }
    );
    return plan;
  }

  /**
   * ONE unified chat turn — the merged organism at work:
   * memory recall → routing → step execution (parallel when allowed) →
   * answer composition (streaming) → persistence + mesh side-effects.
   */
  async chatTurn(args: ChatTurnArgs): Promise<ChatTurnResult> {
    const t0 = Date.now();
    const thread = await db.thread.findUnique({
      where: { id: args.threadId },
      include: { workspace: true, assistant: true },
    });
    if (!thread) throw new Error('Thread not found.');
    const workspace = thread.workspace;

    // Bound assistant (the orchestration-plane persona DNA) — drives system prompt overlay,
    // memory strategy, and answer temperature for this thread.
    const assistant = thread.assistant && thread.assistant.enabled ? thread.assistant : null;
    const systemPrompt = assistant
      ? CORE_SYSTEM_PROMPT + buildAssistantOverlay(assistant)
      : CORE_SYSTEM_PROMPT;
    const memoryKind = (assistant?.memoryType as 'naive' | 'window' | 'summary' | 'vector' | undefined) ?? 'window';
    const memoryWindow = assistant?.memoryWindow ?? 10;
    const answerTemperature = assistant?.temperature;

    // 0) Persist the user message
    const userMessage = await db.message.create({
      data: {
        threadId: args.threadId,
        role: 'user',
        content: args.message,
        planeOrigin: 'core',
      },
    });

    // 1) Load memory: thread history + cross-plane recall (persona-aware strategy)
    const history = await loadThreadHistory({ threadId: args.threadId, memoryKind, windowSize: memoryWindow });
    const recalled = await recallMemories({
      threadId: args.threadId,
      workspaceId: workspace.id,
      query: args.message,
      topK: 5,
    });
    const memoryBlock = formatMemoryContext(recalled);
    const summaryBlock = thread.summary ? `Running conversation summary:\n${thread.summary}\n` : '';

    // 2) Route intent — a forced slash-command plan bypasses the router
    const plan = args.forcedPlan ?? (await this.route(args.threadId, args.message));
    args.onEvent?.({ type: 'plan', payload: { plan: planToPublic(plan) } });

    // 3) Execute steps
    const citations: Citation[] = [];
    const artifacts: ArtifactPayload[] = [];
    const meshResults: MeshOpResult[] = [];
    const stepOutputs: Array<{ step: PlanStep; output: unknown }> = [];

    const executable = plan.steps.filter((s) => s.status !== 'skipped');
    if (plan.parallel && executable.length > 1) {
      const settled = await Promise.allSettled(
        executable.map((step) => this.executeStep(step, { threadId: args.threadId, workspaceId: workspace.id, message: args.message }))
      );
      settled.forEach((outcome, i) => {
        if (outcome.status === 'fulfilled') {
          stepOutputs.push({ step: executable[i], output: outcome.value.output });
          citations.push(...outcome.value.citations);
          artifacts.push(...outcome.value.artifacts);
          meshResults.push(...outcome.value.mesh);
        } else {
          executable[i].status = 'failed';
          executable[i].error = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
        }
      });
    } else {
      for (const step of executable) {
        args.onEvent?.({ type: 'step_start', payload: { stepId: step.id, label: step.label, plane: step.plane } });
        try {
          const outcome = await this.executeStep(step, {
            threadId: args.threadId,
            workspaceId: workspace.id,
            message: args.message,
          });
          stepOutputs.push({ step, output: outcome.output });
          citations.push(...outcome.citations);
          artifacts.push(...outcome.artifacts);
          meshResults.push(...outcome.mesh);
          args.onEvent?.({ type: 'step_done', payload: { stepId: step.id, label: step.label, plane: step.plane } });
        } catch (err: unknown) {
          step.status = 'failed';
          step.error = err instanceof Error ? err.message : String(err);
          args.onEvent?.({
            type: 'step_error',
            payload: { stepId: step.id, label: step.label, error: step.error },
          });
        }
      }
    }

    // 4) Compose the final answer (streaming through onDelta)
    const compositionContext = buildCompositionContext(args.message, stepOutputs, memoryBlock, summaryBlock, plan);
    let answer = '';
    const compositionMessages = [
      { role: 'system' as const, content: systemPrompt },
      ...history.llmMessages.slice(-8),
      { role: 'user' as const, content: compositionContext },
    ];
    const answerRequest = {
      plane: 'core' as const,
      threadId: args.threadId,
      temperature: answerTemperature,
      messages: compositionMessages,
    };
    try {
      for await (const delta of llmProxy.stream(answerRequest)) {
        answer += delta;
        args.onDelta?.(delta);
      }
    } catch {
      // Streaming fallback — single completion
      const response = await llmProxy.complete(answerRequest);
      answer = response.content;
      args.onDelta?.(answer);
    }

    // 5) Follow-up suggestions (plane-annotated)
    const followUps = suggestFollowUps(stepOutputs, artifacts);
    args.onEvent?.({ type: 'follow_ups', payload: { followUps } });

    // 6) Persist assistant message + artifacts + memory
    const assistantMessage = await db.message.create({
      data: {
        threadId: args.threadId,
        role: 'assistant',
        content: answer,
        planeOrigin: plan.primaryPlane === 'mesh' ? 'mesh' : plan.primaryPlane,
        planJson: JSON.stringify(planToPublic(plan)),
        citations: JSON.stringify(citations.slice(0, 10)),
        followUps: JSON.stringify(followUps),
        latencyMs: Date.now() - t0,
      },
    });

    const savedArtifacts: Array<{
      id: string; type: string; title: string; plane: string; format: string; createdAt: Date;
    }> = [];
    for (const artifact of artifacts.slice(0, 8)) {
      const saved = await db.artifact.create({
        data: {
          workspaceId: workspace.id,
          threadId: args.threadId,
          messageId: assistantMessage.id,
          plane: artifact.plane,
          type: artifact.type,
          title: artifact.title,
          format: artifact.format,
          content: artifact.content.slice(0, 60000),
          specJson: JSON.stringify(artifact.spec ?? {}),
          tags: JSON.stringify(artifact.tags ?? []),
          sizeBytes: Buffer.byteLength(artifact.content),
        },
      });
      savedArtifacts.push(saved);
    }

    // Cross-plane memory writes — the organism remembers across planes
    await writeMemory({
      threadId: args.threadId,
      workspaceId: workspace.id,
      plane: 'core',
      entryType: 'plan',
      content: `User asked: ${args.message}\nRouted to ${plan.primaryPlane} (${plan.steps.map((s) => s.capability).join(' → ')}). Answer excerpt: ${answer.slice(0, 500)}`,
      importance: 0.6,
    });
    for (const { step, output } of stepOutputs) {
      await writeMemoryForStep(args.threadId, workspace.id, step, output);
    }
    if (meshResults.length > 0) {
      await recordMeshInMemory({ threadId: args.threadId, workspaceId: workspace.id, results: meshResults });
    }

    // Update thread title on first exchange
    if (history.userMessages.length === 0) {
      await db.thread.update({
        where: { id: args.threadId },
        data: { title: args.message.slice(0, 60) },
      });
    }

    args.onEvent?.({
      type: 'done',
      payload: {
        messageId: assistantMessage.id,
        artifacts: savedArtifacts.map((a) => ({
          id: a.id,
          type: a.type,
          title: a.title,
          plane: a.plane,
          format: a.format,
        })),
        mesh: meshResults.map((m) => ({ edge: m.edge, summary: m.summary })),
      },
    });

    kernelBus.emit('chat.done', { messageId: assistantMessage.id, plane: plan.primaryPlane }, { plane: 'core', threadId: args.threadId });

    return {
      messageId: assistantMessage.id,
      userMessageId: userMessage.id,
      content: answer,
      plan,
      citations,
      artifacts,
      followUps,
      mesh: meshResults,
      model: getMakosConfig().llm.primaryModel,
      latencyMs: Date.now() - t0,
    };
  }

  /** Execute ONE plan step against its plane, collecting outputs + mesh ops. */
  private async executeStep(
    step: PlanStep,
    ctx: { threadId: string; workspaceId: string; message: string }
  ): Promise<{ output: unknown; citations: Citation[]; artifacts: ArtifactPayload[]; mesh: MeshOpResult[] }> {
    const t0 = Date.now();
    step.status = 'running';
    const citations: Citation[] = [];
    const artifacts: ArtifactPayload[] = [];
    const mesh: MeshOpResult[] = [];

    switch (step.capability) {
      case 'core.chat': {
        // Pure conversation — handled by final composition
        step.status = 'succeeded';
        step.output = { handled: 'composition' };
        step.durationMs = Date.now() - t0;
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'mercury.analyze': {
        const analysis = await mercuryEngine.analyze({
          sourceId: String(step.input.sourceId),
          question: String(step.input.question ?? ctx.message),
          threadId: ctx.threadId,
          workspaceId: ctx.workspaceId,
        });
        step.status = 'succeeded';
        step.output = {
          sql: analysis.sql,
          rowCount: analysis.result.rowCount,
          columns: analysis.result.columns,
          rows: analysis.result.rows.slice(0, 25),
          narrative: analysis.narrative,
          chart: analysis.chart,
        };
        step.durationMs = Date.now() - t0;
        citations.push({
          plane: 'mercury',
          label: `SQL · ${analysis.result.rowCount} rows`,
          locator: analysis.sql,
          snippet: analysis.sql.slice(0, 200),
        });
        for (const artifact of analysis.artifacts ?? []) {
          artifacts.push({
            plane: 'mercury',
            type: artifact.type as ArtifactPayload['type'],
            title: artifact.title,
            format: artifact.format as ArtifactPayload['format'],
            content: artifact.content,
            spec: artifact.spec,
            tags: ['mercury', 'analysis'],
          });
        }
        // MESH EDGE: Mercury→Venus (auto-ingest analysis as knowledge)
        if (analysis.result.rowCount > 0) {
          try {
            mesh.push(
              await meshMercuryToVenus({
                workspaceId: ctx.workspaceId,
                question: String(step.input.question ?? ctx.message),
                sql: analysis.sql,
                result: analysis.result,
              })
            );
          } catch { /* mesh is opportunistic */ }
        }
        // MESH EDGE: Mercury→Mars (auto-save dataset)
        if (analysis.result.rowCount > 0) {
          try {
            mesh.push(
              await meshMercuryToMars({
                question: String(step.input.question ?? ctx.message),
                sql: analysis.sql,
                result: analysis.result,
              })
            );
          } catch { /* mesh is opportunistic */ }
        }
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'mercury.query': {
        const result = await mercuryEngine.query(String(step.input.sourceId), String(step.input.sql));
        step.status = 'succeeded';
        step.output = { columns: result.columns, rows: result.rows.slice(0, 25), rowCount: result.rowCount, sql: result.sql };
        step.durationMs = Date.now() - t0;
        artifacts.push({
          plane: 'mercury',
          type: 'dataset',
          title: `SQL result · ${result.rowCount} rows`,
          format: 'csv',
          content: resultToCsv(result),
          tags: ['mercury', 'sql'],
        });
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'venus.chat': {
        const result = await venusEngine.chat({
          workspaceSlug: (await db.workspace.findUnique({ where: { id: ctx.workspaceId } }))!.slug,
          workspaceId: ctx.workspaceId,
          message: String(step.input.message ?? ctx.message),
          history: [],
          threadId: ctx.threadId,
        });
        step.status = 'succeeded';
        step.output = { answer: result.answer, citations: result.citations, refused: result.refused };
        step.durationMs = Date.now() - t0;
        citations.push(...result.citations);
        if (result.refused) {
          // MESH EDGE: Venus→Mercury (no docs → try live data)
          try {
            mesh.push(
              await meshVenusToMercurySafe({
                workspaceId: ctx.workspaceId,
                question: String(step.input.message ?? ctx.message),
              })
            );
          } catch { /* opportunistic */ }
        }
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'venus.summarize': {
        const docs = await db.document.findMany({
          where: { workspaceId: ctx.workspaceId, status: 'ready' },
          take: 10,
          select: { id: true },
        });
        const result = await venusEngine.summarize({ workspaceId: ctx.workspaceId, documentIds: docs.map((d) => d.id) });
        step.status = 'succeeded';
        step.output = { summary: result.summary, documents: result.documentCount };
        step.durationMs = Date.now() - t0;
        artifacts.push({
          plane: 'venus',
          type: 'summary',
          title: 'Knowledge base summary',
          format: 'md',
          content: result.summary,
          tags: ['venus', 'summary'],
        });
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'mars.generate': {
        const kind = (step.input.kind as 'report' | 'document' | 'website') ?? 'report';
        // Enrich the brief with upstream step outputs when part of a mesh plan
        const brief = enrichBrief(String(step.input.brief ?? ctx.message), stepOutputsOf(step));
        const doc = await marsEngine.generate({
          brief,
          kind,
          threadId: ctx.threadId,
          workspaceId: ctx.workspaceId,
          title: step.input.title ? String(step.input.title) : undefined,
        });
        step.status = 'succeeded';
        step.output = { path: doc.path, title: doc.title, kind: doc.kind, bytes: doc.sizeBytes };
        step.durationMs = Date.now() - t0;
        artifacts.push({
          plane: 'mars',
          type: doc.kind === 'website' ? 'website' : 'document',
          title: doc.title,
          format: doc.format,
          content: doc.content,
          tags: ['mars', doc.kind],
        });
        // MESH EDGE: Mars→Venus (artifact becomes visual knowledge)
        try {
          mesh.push(
            await meshMarsToVenus({
              workspaceId: ctx.workspaceId,
              title: doc.title,
              content: doc.content.slice(0, 30000),
            })
          );
        } catch { /* opportunistic */ }
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'mars.file': {
        const result = await marsEngine.file({
          op: (step.input.op as 'list') ?? 'list',
          path: String(step.input.path ?? '/'),
          content: step.input.content ? String(step.input.content) : undefined,
          workspaceId: ctx.workspaceId,
          threadId: ctx.threadId,
        });
        step.status = 'succeeded';
        step.output = result as unknown as Record<string, unknown>;
        step.durationMs = Date.now() - t0;
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'mars.organize': {
        const result = await marsEngine.organize({ workspaceId: ctx.workspaceId });
        step.status = 'succeeded';
        step.output = { moved: result.moved.length, folders: result.createdFolders };
        step.durationMs = Date.now() - t0;
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'mars.sandbox': {
        const result = await marsEngine.sandbox({ code: String(step.input.code ?? ''), threadId: ctx.threadId });
        step.status = result.error ? 'succeeded' : 'succeeded';
        step.output = { logs: result.logs, result: result.result, error: result.error, timedOut: result.timedOut };
        step.durationMs = Date.now() - t0;
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'mars.browser': {
        const state = await marsEngine.browserNavigate({ url: String(step.input.url ?? ''), threadId: ctx.threadId });
        step.status = 'succeeded';
        step.output = { url: state.url, title: state.title, excerpt: state.excerpt, headings: state.headings.slice(0, 10) };
        step.durationMs = Date.now() - t0;
        citations.push({
          plane: 'mars',
          label: state.title,
          locator: state.url,
          snippet: state.excerpt.slice(0, 240),
        });
        // MESH EDGE: Mars→Venus (page becomes knowledge)
        try {
          mesh.push(
            await meshMarsToVenus({
              workspaceId: ctx.workspaceId,
              title: `Web page · ${state.title}`,
              content: `# ${state.title}\nSource: ${state.url}\n\n${state.excerpt}`,
            })
          );
        } catch { /* opportunistic */ }
        return { output: step.output, citations, artifacts, mesh };
      }
      case 'mars.perceive': {
        const result = await marsEngine.perceive({
          base64: String(step.input.base64 ?? ''),
          question: step.input.question ? String(step.input.question) : undefined,
          threadId: ctx.threadId,
        });
        step.status = 'succeeded';
        step.output = result as unknown as Record<string, unknown>;
        step.durationMs = Date.now() - t0;
        return { output: step.output, citations, artifacts, mesh };
      }
      default:
        step.status = 'failed';
        step.error = `Unknown capability: ${step.capability}`;
        return { output: null, citations, artifacts, mesh };
    }
  }

  /** Kernel metrics snapshot for the health dashboard. */
  async metrics(): Promise<{
    uptimeMs: number;
    planes: unknown[];
    eventsProcessed: number;
    llmCalls: number;
    tokensUsed: number;
    activeThreads: number;
    version: string;
  }> {
    const [tokens, threads] = await Promise.all([
      db.tokenUsage.aggregate({ _sum: { totalTokens: true }, _count: true }),
      db.thread.count({ where: { isArchived: false } }),
    ]);
    return {
      uptimeMs: planeRegistry.uptimeMs(),
      planes: planeRegistry.snapshot(),
      eventsProcessed: kernelBus.processed,
      llmCalls: tokens._count,
      tokensUsed: tokens._sum.totalTokens ?? 0,
      activeThreads: threads,
      version: getMakosConfig().version,
    };
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function planToPublic(plan: ExecutionPlan) {
  return {
    id: plan.id,
    primaryPlane: plan.primaryPlane,
    confidence: Number(plan.confidence.toFixed(2)),
    usedLlmClassifier: plan.usedLlmClassifier,
    matchedKeywords: plan.matchedKeywords,
    parallel: plan.parallel,
    rationale: plan.rationale,
    steps: plan.steps.map((s) => ({
      id: s.id,
      plane: s.plane,
      capability: s.capability,
      label: s.label,
      status: s.status,
      error: s.error,
      durationMs: s.durationMs,
    })),
  };
}

// Context injection for plan execution (mesh briefs see upstream outputs)
const stepOutputRegistry = new Map<string, unknown[]>();
function stepOutputsOf(step: PlanStep): Array<{ capability: string; output: unknown }> {
  const outputs = stepOutputRegistry.get(step.id) ?? [];
  return outputs as Array<{ capability: string; output: unknown }>;
}
export function registerStepOutputs(stepId: string, outputs: unknown[]): void {
  stepOutputRegistry.set(stepId, outputs);
}

function enrichBrief(brief: string, upstream: Array<{ capability: string; output: unknown }>): string {
  if (!upstream || upstream.length === 0) return brief;
  const analysis = upstream.find((u) => u.capability === 'mercury.analyze')?.output as
    | { sql?: string; narrative?: string; rows?: Record<string, unknown>[]; columns?: string[] }
    | undefined;
  if (analysis) {
    return `${brief}\n\nIncorporate this live analysis (Mercury plane output):\nSQL: ${analysis.sql}\nNarrative: ${analysis.narrative}\nData (${analysis.rows?.length ?? 0} rows): ${JSON.stringify(analysis.rows?.slice(0, 10) ?? [])}`;
  }
  const venusOut = upstream.find((u) => u.capability.startsWith('venus'))?.output as
    | { answer?: string }
    | undefined;
  if (venusOut?.answer) {
    return `${brief}\n\nIncorporate this knowledge-base context (Venus plane output):\n${venusOut.answer.slice(0, 3000)}`;
  }
  return brief;
}

function buildCompositionContext(
  message: string,
  stepOutputs: Array<{ step: PlanStep; output: unknown }>,
  memoryBlock: string,
  summaryBlock: string,
  plan: ExecutionPlan
): string {
  const parts: string[] = [`User question: ${message}`];
  if (summaryBlock) parts.push(summaryBlock);
  if (memoryBlock) parts.push(`Relevant cross-plane memory:\n${memoryBlock}`);
  if (stepOutputs.length > 0) {
    parts.push('Tool execution results (from your own planes):');
    for (const { step, output } of stepOutputs) {
      parts.push(`### ${step.label} [${step.plane}]\n\`\`\`json\n${JSON.stringify(output, null, 1).slice(0, 5000)}\n\`\`\``);
    }
  }
  parts.push(
    'Now answer the user. If tool results contain the answer, use them precisely (numbers, paths, citations). If a step failed, say what failed and suggest an alternative. Never mention "planes" as separate systems — you did this work yourself.'
  );
  void plan;
  return parts.join('\n\n');
}

function suggestFollowUps(
  stepOutputs: Array<{ step: PlanStep; output: unknown }>,
  artifacts: ArtifactPayload[]
): Array<{ text: string; plane: string }> {
  const suggestions: Array<{ text: string; plane: string }> = [];
  const hasMercury = stepOutputs.some((s) => s.step.capability.startsWith('mercury'));
  const hasVenus = stepOutputs.some((s) => s.step.capability.startsWith('venus'));
  const hasMarsGenerate = stepOutputs.some((s) => s.step.capability === 'mars.generate');

  if (hasMercury) {
    suggestions.push({ text: 'Visualize this as a chart', plane: 'mercury' });
    if (!hasMarsGenerate) suggestions.push({ text: 'Save this analysis as a report', plane: 'mars' });
    suggestions.push({ text: 'Compare this with last period', plane: 'mercury' });
  }
  if (hasVenus) {
    suggestions.push({ text: 'Summarize all workspace documents', plane: 'venus' });
    suggestions.push({ text: 'Show the sources for this answer', plane: 'venus' });
  }
  if (artifacts.some((a) => a.type === 'website' || a.type === 'document')) {
    suggestions.push({ text: 'List my generated files', plane: 'mars' });
  }
  suggestions.push({ text: 'What else can you do?', plane: 'core' });
  return suggestions.slice(0, 4);
}

async function writeMemoryForStep(threadId: string, workspaceId: string, step: PlanStep, output: unknown): Promise<void> {
  try {
    if (step.capability === 'mercury.analyze') {
      const o = output as { sql?: string; narrative?: string };
      await writeMemory({
        threadId,
        workspaceId,
        plane: 'mercury',
        entryType: 'sql_result',
        content: `Analysis of "${step.input.question}": SQL=${o.sql}. Findings: ${o.narrative?.slice(0, 500)}`,
        importance: 0.8,
      });
    } else if (step.capability === 'mars.generate') {
      const o = output as { path?: string; title?: string };
      await writeMemory({
        threadId,
        workspaceId,
        plane: 'mars',
        entryType: 'file',
        content: `Generated ${o.title} at ${o.path}`,
        importance: 0.6,
      });
    } else if (step.capability === 'venus.chat') {
      const o = output as { answer?: string };
      await writeMemory({
        threadId,
        workspaceId,
        plane: 'venus',
        entryType: 'document_chunk',
        content: o.answer?.slice(0, 800) ?? '',
        importance: 0.6,
      });
    }
  } catch {
    /* memory best-effort */
  }
}

// Venus→Mercury safe wrapper (avoids circular import churn in mesh)
async function meshVenusToMercurySafe(args: { workspaceId: string; question: string }): Promise<MeshOpResult> {
  const { meshVenusToMercury } = await import('./mesh');
  return meshVenusToMercury({ workspaceId: args.workspaceId, question: args.question, retrievalExcerpt: '' });
}

const globalForCore = globalThis as unknown as { __makosCore?: CoreEngine };
export const coreEngine: CoreEngine = globalForCore.__makosCore ?? new CoreEngine();
globalForCore.__makosCore = coreEngine;
