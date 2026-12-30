/**
 * MAKOS Core - the kernel.
 * System status (real metrics), boot identity, and the unified chat orchestrator
 * that routes every message through the right plane.
 */
import { db } from '@/lib/db';
import type {
  AgentId,
  ChatMessage,
  ChatStreamEvent,
  Plane,
  SystemStatus,
  ToolTrace,
} from '@/types/makos';
import { chatComplete, chatStream, type LlmMessage } from './llm';
import { routeIntent } from './router';
import { runFusion, chartArtifactFromQuery } from './fusion';
import { listTablesMeta } from '../mercury/schema';
import { runQuery } from '../mercury/engine';
import { textToSql } from '../mercury/sqlgen';
import { recommendChart } from '../mercury/charts';
import { answerWithKnowledge } from '../venus/rag';
import { search } from '../venus/retrieval';
import { runTask } from '../mars/runner';
import { chunkAnswer } from '../agents/runtime';
import { AGENTS } from '../agents/registry';
import { humainToolCount } from '@/lib/humain/tools';

export const KERNEL_VERSION = '0.13.0';
export const KERNEL_BUILD = 'ORGANIZATION CORE';
export const KERNEL_LABEL = `MAKOS v${KERNEL_VERSION} - build ${KERNEL_BUILD}`;

const BOOT_TIME = Date.now();

export const BOOT_LINES: string[] = [
  'MAKOS v0.4 - starting kernel',
  'Knowledge, data and action planes ..... ready',
  'Agent runtime and tools ............... linked',
  'Z.ai model gateway ................... connected',
  'humain.master_agent .................. awake',
  'All systems nominal. Welcome back, operator.',
];

/* ------------------------------ system status ------------------------------ */

const TEN_MIN_MS = 10 * 60 * 1000;

async function recentCount(
  table:
    | 'queryHistory' | 'agentRun' | 'taskRun' | 'knowledgeDoc'
    | 'humainSession' | 'humainMemory'
): Promise<number> {
  const since = new Date(Date.now() - TEN_MIN_MS);
  try {
    if (table === 'queryHistory') return db.queryHistory.count({ where: { createdAt: { gte: since } } });
    if (table === 'agentRun') return db.agentRun.count({ where: { createdAt: { gte: since } } });
    if (table === 'taskRun') return db.taskRun.count({ where: { createdAt: { gte: since } } });
    if (table === 'humainSession') return db.humainSession.count({ where: { updatedAt: { gte: since } } });
    if (table === 'humainMemory') return db.humainMemory.count({ where: { createdAt: { gte: since } } });
    return db.knowledgeDoc.count({ where: { createdAt: { gte: since } } });
  } catch {
    return 0;
  }
}

function loadFrom(recentCount_: number): number {
  return Math.min(0.95, Math.round((0.12 + recentCount_ * 0.09) * 100) / 100);
}

export async function getSystemStatus(): Promise<SystemStatus> {
  const [
    totalQueries,
    okQueries,
    avgDurationAgg,
    totalDocs,
    totalChunks,
    totalRuns,
    totalTasks,
    doneTasks,
    recentQueries,
    recentRuns,
    recentTasks,
    recentDocs,
    humainSessions,
    humainMemories,
    humainSkills,
    recentHumain,
  ] = await Promise.all([
    db.queryHistory.count(),
    db.queryHistory.count({ where: { ok: true } }),
    db.queryHistory.aggregate({ _avg: { durationMs: true } }),
    db.knowledgeDoc.count(),
    db.knowledgeChunk.count(),
    db.agentRun.count(),
    db.taskRun.count(),
    db.taskRun.count({ where: { status: 'done' } }),
    recentCount('queryHistory'),
    recentCount('agentRun'),
    recentCount('taskRun'),
    recentCount('knowledgeDoc'),
    db.humainSession.count().catch(() => 0),
    db.humainMemory.count().catch(() => 0),
    db.humainSkill.count().catch(() => 0),
    recentCount('humainSession'),
  ]);

  const avgMs = Math.round(avgDurationAgg._avg.durationMs ?? 0);
  const uptimeSec = Math.floor((Date.now() - BOOT_TIME) / 1000);

  const planes: SystemStatus['planes'] = [
    {
      plane: 'humain',
      name: 'Humain',
      role: 'Master agent - autonomous orchestration, live web research, memory, skills, delegation',
      status: 'nominal',
      load: loadFrom(recentHumain),
      metrics: [
        { label: 'Sessions', value: String(humainSessions) },
        { label: 'Memories', value: String(humainMemories) },
        { label: 'Skills', value: String(humainSkills) },
        { label: 'Tools', value: `${humainToolCount()}` },
        { label: 'Model', value: 'Z.ai GLM-4' },
      ],
      accent: 'rose',
    },
    {
      plane: 'mercury',
      name: 'Mercury',
      role: 'Data plane - datasets, SQL engine, connectors',
      status: 'nominal',
      load: loadFrom(recentQueries),
      metrics: [
        { label: 'Queries', value: String(totalQueries) },
        {
          label: 'Success rate',
          value: totalQueries ? `${Math.round((okQueries / totalQueries) * 100)}%` : ' - ',
        },
        { label: 'Avg latency', value: `${avgMs}ms` },
      ],
      accent: 'amber',
    },
    {
      plane: 'venus',
      name: 'Venus',
      role: 'Knowledge plane - documents, chunks, hybrid retrieval',
      status: 'nominal',
      load: loadFrom(recentDocs),
      metrics: [
        { label: 'Documents', value: String(totalDocs) },
        { label: 'Chunks', value: String(totalChunks) },
        { label: 'Retrieval', value: 'BM25+TFIDF→RRF' },
      ],
      accent: 'emerald',
    },
    {
      plane: 'mars',
      name: 'Mars',
      role: 'Action plane - reports, summaries, page fetch',
      status: 'nominal',
      load: loadFrom(recentTasks),
      metrics: [
        { label: 'Tasks', value: String(totalTasks) },
        { label: 'Completed', value: String(doneTasks) },
      ],
      accent: 'vermilion',
    },
    {
      plane: 'agents',
      name: 'Agents',
      role: 'ATLAS & NOVA - analytics and data science operations',
      status: 'nominal',
      load: loadFrom(recentRuns),
      metrics: [
        { label: 'Agent runs', value: String(totalRuns) },
        {
          label: 'Agents online',
          value: `${AGENTS.filter((a) => a.status === 'online').length}/${AGENTS.length}`,
        },
        { label: 'Model', value: 'glm-4-plus' },
      ],
      accent: 'amber',
    },
    {
      plane: 'core',
      name: 'Core',
      role: 'Orchestration - routing, chat, kernel services',
      status: 'nominal',
      load: loadFrom(recentQueries + recentRuns),
      metrics: [
        { label: 'Uptime', value: `${Math.floor(uptimeSec / 60)}m ${uptimeSec % 60}s` },
        { label: 'Version', value: KERNEL_VERSION },
        { label: 'Build', value: KERNEL_BUILD },
      ],
      accent: 'rose',
    },
  ];

  const strength = (boost: number) => Math.min(0.95, Math.round((0.7 + boost) * 100) / 100);
  const mesh: SystemStatus['mesh'] = {
    edges: [
      { from: 'humain', to: 'mercury', strength: strength(Math.min(recentHumain, 3) * 0.08) },
      { from: 'humain', to: 'venus', strength: strength(0) },
      { from: 'humain', to: 'mars', strength: strength(0) },
      { from: 'humain', to: 'agents', strength: strength(Math.min(recentRuns, 3) * 0.06) },
      { from: 'humain', to: 'core', strength: strength(Math.min(recentHumain, 3) * 0.05) },
      { from: 'mercury', to: 'venus', strength: strength(0) },
      { from: 'mercury', to: 'mars', strength: strength(0) },
      { from: 'mercury', to: 'core', strength: strength(Math.min(recentQueries, 3) * 0.05) },
      { from: 'venus', to: 'mars', strength: strength(0) },
      { from: 'venus', to: 'core', strength: strength(0) },
      { from: 'mars', to: 'core', strength: strength(0) },
      { from: 'agents', to: 'mercury', strength: strength(Math.min(recentRuns, 3) * 0.08) },
      { from: 'agents', to: 'venus', strength: strength(0) },
      { from: 'agents', to: 'mars', strength: strength(Math.min(recentTasks, 3) * 0.05) },
      { from: 'agents', to: 'core', strength: strength(0) },
    ],
  };

  return {
    version: KERNEL_VERSION,
    kernel: KERNEL_LABEL,
    uptimeSec,
    planes,
    mesh,
    totals: {
      queries: totalQueries,
      documents: totalDocs,
      agentRuns: totalRuns,
      tasks: totalTasks,
    },
  };
}

/* ------------------------------ unified chat ------------------------------ */

const CORE_SYSTEM =
  'You are the MAKOS kernel core - the orchestration intelligence of the MAKOS unified AI platform. ' +
  'MAKOS unifies data (Mercury), knowledge (Venus), actions (Mars) and two specialist agents: ATLAS the AI Analyst ' +
  '(visualization & BI) and NOVA the AI Scientist (data mining & statistics). You answer general questions, explain ' +
  'the platform, and help operators route their work. Be warm, precise and concise.';

const URL_RE = /https?:\/\/\S+/i;

/** Push-pull queue that bridges streaming callbacks into an async generator. */
class DeltaQueue {
  private items: string[] = [];
  private waiter: (() => void) | null = null;
  private closed = false;

  push(text: string): void {
    this.items.push(text);
    const w = this.waiter;
    this.waiter = null;
    w?.();
  }

  close(): void {
    this.closed = true;
    const w = this.waiter;
    this.waiter = null;
    w?.();
  }

  async *drain(): AsyncGenerator<string> {
    for (;;) {
      while (this.items.length > 0) yield this.items.shift() as string;
      if (this.closed) return;
      await new Promise<void>((resolve) => {
        this.waiter = resolve;
      });
    }
  }
}

function historyToLlm(history?: ChatMessage[]): LlmMessage[] {
  if (!Array.isArray(history)) return [];
  return history
    .filter((m) => m && typeof m.content === 'string' && m.role !== 'system')
    .slice(-12)
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
}

async function ensureConversation(sessionId: string, firstMessage: string) {
  const existing = await db.conversation.findFirst({ where: { sessionId } });
  if (existing) return existing;
  return db.conversation.create({
    data: { sessionId, title: firstMessage.slice(0, 60) || 'New session' },
  });
}

/**
 * The unified chat orchestrator. Routes by intent, delegates to planes/agents,
 * streams events, and persists the exchange.
 */
export async function* chat(
  message: string,
  history?: ChatMessage[],
  sessionId = 'default'
): AsyncGenerator<ChatStreamEvent> {
  const toolTraces: ToolTrace[] = [];
  let answer = '';
  let plane: Plane = 'core';
  let routerKind: 'fast' | 'llm' = 'fast';
  let confidence = 0.5;
  let routedAgent: AgentId | undefined;

  try {
    const route = await routeIntent(message);
    plane = route.plane;
    routerKind = route.router;
    confidence = route.confidence;
    routedAgent = route.agentId;

    // HUMAIN persists its own session graph - skip the generic conversation row.
    let conversation: { id: string } | null = null;
    if (plane !== 'humain') {
      conversation = await ensureConversation(sessionId, message);
      await db.message.create({
        data: { conversationId: conversation.id, role: 'user', content: message },
      });
    }

    yield {
      type: 'meta',
      plane,
      router: routerKind,
      confidence,
      ...(routedAgent ? { routedToAgent: routedAgent } : {}),
    };

    /* ------------------------------ HUMAIN (MASTER AGENT) ------------------------------ */
    if (plane === 'humain') {
      // The master agent now lives in its own console (HUMAIN chat) with a full
      // autonomous turn loop. The legacy Command Center forwards the operator
      // there for any master-agent mission.
      answer =
        'I am the Mercury/Venus/Mars quick lane. For full autonomous missions - web research, ' +
        'multi-step tool work, memory and delegation - open the HUMAIN console (the primary chat) ' +
        'and ask me there. I will take it end to end.';
      for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
    }

    /* ------------------------------ MERCURY ------------------------------ */
    if (plane === 'mercury') {
      const tables = await listTablesMeta();
      if (tables.length === 0) {
        answer =
          'The Mercury data plane has no datasets connected yet. Register a source (SQLite, CSV, JSON or an external cluster) and then ask me to query it.';
        for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
      } else {
        // SQL self-correction loop: generate → execute → on failure, re-generate
        // with the error feedback (one retry), then degrade gracefully.
        let { sql } = await textToSql(message, tables);
        let result: Awaited<ReturnType<typeof runQuery>> | null = null;
        let lastError = '';

        for (let attempt = 0; attempt < 2 && !result; attempt++) {
          yield {
            type: 'tool',
            name: attempt === 0 ? 'text_to_sql' : 'sql_self_correct',
            detail: sql,
          };
          toolTraces.push({ name: attempt === 0 ? 'text_to_sql' : 'sql_self_correct', detail: sql });
          try {
            result = await runQuery(sql, { sourceName: 'mercury' });
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            if (attempt === 0) {
              try {
                const retry = await textToSql(
                  `${message}\n\nThe previous SQL attempt failed with: ${lastError}\nUse ONLY tables and columns that exist in the provided schema.`,
                  tables
                );
                sql = retry.sql;
              } catch {
                break;
              }
            }
          }
        }

        if (!result) {
          toolTraces.push({ name: 'run_query', detail: `error: ${lastError.slice(0, 140)}` });
          answer =
            `The Mercury SQL engine could not resolve this question against the connected schema ` +
            `(last error: ${lastError.slice(0, 140)}). Try naming the dataset explicitly, or hand it to ` +
            `the agent mesh - ATLAS profiles the data first and then charts it reliably.`;
          for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
        } else {
        yield {
          type: 'tool',
          name: 'run_query',
          detail: `${result.rowCount} rows in ${result.durationMs}ms`,
        };
        toolTraces.push({
          name: 'run_query',
          detail: `${result.rowCount} rows in ${result.durationMs}ms`,
          durationMs: result.durationMs,
        });

        const rec = recommendChart(message, result);
        const chartDetail =
          rec.chartType !== 'table' ? `${rec.chartType} (x: ${rec.xKey})` : 'table view';
        yield { type: 'tool', name: 'chart_recommendation', detail: chartDetail };
        toolTraces.push({ name: 'chart_recommendation', detail: chartDetail });

        // In-chat visualization: every Mercury answer carries its chart artifact.
        const chartArt = chartArtifactFromQuery(message, result, {});
        if (chartArt) {
          yield { type: 'artifact', artifact: chartArt, fromAgent: 'analyst' };
        }

        const dataPreview = JSON.stringify(result.rows.slice(0, 40));
        const context = `Schema used: ${tables.map((t) => t.name).join(', ')}\nSQL: ${sql}\nRows returned: ${result.rowCount}\nData (first 40 rows): ${dataPreview}\nSuggested visualization: ${rec.chartType}`;
        const messages: LlmMessage[] = [
          {
            role: 'system',
            content:
              'You are the Mercury data plane of MAKOS. Answer the user question from the SQL result data. ' +
              'Lead with the direct answer and key numbers, add one or two insights. You may use a compact ' +
              'markdown list of top rows when useful. Under 200 words.',
          },
          { role: 'user', content: `${context}\n\nQuestion: ${message}` },
        ];

        const queue = new DeltaQueue();
        let streamed = '';
        const chained = chatStream(messages, (d) => {
          streamed += d;
          queue.push(d);
        }).finally(() => queue.close());
        for await (const delta of queue.drain()) yield { type: 'delta', text: delta };
        await chained;
        answer = streamed;

        if (!answer) {
          answer =
            result.rowCount > 0
              ? `Query executed (${result.rowCount} rows, ${result.durationMs}ms):\n\n${result.rows
                  .slice(0, 8)
                  .map((r) => JSON.stringify(r))
                  .join('\n')}`
              : 'The query ran successfully but returned no rows.';
          for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
        }
        }
      }
    }

    /* ------------------------------- VENUS ------------------------------- */
    else if (plane === 'venus') {
      const preHits = await search(message, 5);
      yield {
        type: 'tool',
        name: 'knowledge_search',
        detail: `${preHits.length} chunk(s) from ${new Set(preHits.map((h) => h.docTitle)).size} doc(s)`,
      };
      toolTraces.push({
        name: 'knowledge_search',
        detail: preHits.map((h) => h.docTitle).slice(0, 3).join(', ') || 'no matches',
      });

      const queue = new DeltaQueue();
      let streamed = '';
      const chained = answerWithKnowledge(message, (d) => {
        streamed += d;
        queue.push(d);
      }).finally(() => queue.close());
      for await (const delta of queue.drain()) yield { type: 'delta', text: delta };
      const rag = await chained;
      answer = streamed || rag.answer;

      if (!streamed && answer) {
        for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
      }
      if (rag.sources.length > 0 && !/\[\d+\]/.test(answer)) {
        const suffix = `\n\nSources: ${rag.sources.map((s) => s.docTitle).join('; ')}`;
        answer += suffix;
        if (streamed) yield { type: 'delta', text: suffix };
      }
    }

    /* -------------------------------- MARS -------------------------------- */
    else if (plane === 'mars') {
      const urlMatch = message.match(URL_RE);
      let taskType: 'fetch' | 'summarize' | 'report' = 'report';
      let payload: Record<string, string> = {};
      if (urlMatch) {
        taskType = 'fetch';
        payload = { url: urlMatch[0] };
      } else if (message.length > 600) {
        taskType = 'summarize';
        payload = { text: message };
      } else {
        payload = { topic: message };
      }

      yield { type: 'tool', name: 'mars_task', detail: `action=${taskType}` };
      const task = await runTask(taskType, payload);
      answer = task.output ?? 'The action completed.';
      toolTraces.push({
        name: 'mars_task',
        detail: `${taskType} → ${task.status}${task.durationMs ? ` (${task.durationMs}ms)` : ''}`,
        durationMs: task.durationMs,
      });
      // Action artifacts stream into the conversation too.
      if (Array.isArray(task.artifacts)) {
        for (const art of task.artifacts) {
          yield { type: 'artifact', artifact: art };
        }
      }
      for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
    }

    /* ------------------------------- AGENTS (FUSION) ------------------------------- */
    else if (plane === 'agents') {
      // The fusion orchestrator assembles the ATLAS + NOVA team, streams the
      // full mission (team → plan → steps → artifacts → synthesis) and we
      // forward every event to the client while tracking state for persistence.
      let fusionAnswer = '';
      let fusionTeam: AgentId[] = [];

      for await (const ev of runFusion(message, history, sessionId)) {
        if (ev.type === 'delta') {
          fusionAnswer += ev.text;
        } else if (ev.type === 'artifact') {
          if (ev.fromAgent) {
            toolTraces.push({
              name: `${ev.fromAgent === 'analyst' ? 'atlas' : 'nova'}·artifact`,
              detail: `${ev.artifact.type}: ${ev.artifact.title}`,
            });
          }
        } else if (ev.type === 'team') {
          fusionTeam = ev.agents;
          routedAgent = ev.lead;
        } else if (ev.type === 'step-end') {
          toolTraces.push({
            name: `${ev.agent === 'analyst' ? 'atlas' : 'nova'}·${ev.tool}`,
            detail: ev.status === 'ok' ? `${ev.durationMs}ms` : ev.detail.slice(0, 120),
            durationMs: ev.durationMs,
          });
        }
        yield ev;
      }

      answer = fusionAnswer;
      if (fusionTeam.length > 0) {
        const teamDetail = fusionTeam.map((a) => (a === 'analyst' ? 'ATLAS' : 'NOVA')).join(' + ');
        toolTraces.unshift({ name: 'fusion_team', detail: teamDetail });
      }
    }

    /* -------------------------------- CORE -------------------------------- */
    else {
      const messages: LlmMessage[] = [
        { role: 'system', content: CORE_SYSTEM },
        ...historyToLlm(history),
        { role: 'user', content: message },
      ];
      const queue = new DeltaQueue();
      let streamed = '';
      const chained = chatStream(messages, (d) => {
        streamed += d;
        queue.push(d);
      }).finally(() => queue.close());
      for await (const delta of queue.drain()) yield { type: 'delta', text: delta };
      await chained;
      answer = streamed;
      if (!answer) {
        answer = await chatComplete(messages);
        for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
      }
    }

    /* ------------------------------ PERSIST ------------------------------ */
    let messageId: string | undefined;
    if (conversation) {
      try {
        const saved = await db.message.create({
          data: {
            conversationId: conversation.id,
            role: 'assistant',
            content: answer.slice(0, 8000),
            plane,
            agentId: routedAgent ?? null,
            toolCallsJson: JSON.stringify(toolTraces).slice(0, 8000),
          },
        });
        messageId = saved.id;
        await db.conversation.update({
          where: { id: conversation.id },
          data: { plane, agentId: routedAgent ?? null },
        });
      } catch (err) {
        console.error('[makos:kernel] failed to persist assistant message:', err);
      }
    }

    yield { type: 'done', messageId, usage: {} };
  } catch (err) {
    console.error('[makos:kernel] chat error:', err);
    yield {
      type: 'error',
      message: err instanceof Error ? err.message : 'The kernel hit an unexpected fault.',
    };
  }
}
