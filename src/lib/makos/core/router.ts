/**
 * MAKOS Core — two-stage intent router.
 * Stage 1: fast keyword scoring (no LLM). Stage 2: LLM classification when the
 * fast router is inconclusive. Always resolves to a plane (default: core).
 */
import { db } from '@/lib/db';
import type { AgentId, Plane } from '@/types/makos';
import { chatJSON } from './llm';
import type { ExecutionPlan, PlanStep } from './types';

export interface RouteResult {
  plane: Plane;
  confidence: number;
  router: 'fast' | 'llm';
  agentId?: AgentId;
}

const KEYWORDS: Record<Plane, string[]> = {
  humain: [
    'humain', 'master agent', 'autonomous', 'orchestrate', 'multi-step', 'step by step',
    'end to end', 'end-to-end', 'deep dive', 'full analysis', 'investigate', 'diagnose',
    'web search', 'search the web', 'google', 'look up', 'research', 'browse',
    'remember', 'memorize', 'what do you remember', 'memory', 'skill', 'skills',
    'take care of', 'handle it', 'do it all', 'plan and execute', 'use your tools',
  ],
  mercury: [
    'sql', 'query', 'database', 'table', 'chart', 'dashboard', 'connect', 'dataset',
    'data source', 'revenue', 'sales', 'rows', 'columns', 'schema', 'select',
    'group by', 'join', 'aggregate', 'sum', 'average', 'count', 'preview',
  ],
  venus: [
    'document', 'knowledge', 'doc', 'docs', 'search', 'ingest', 'chunk', 'rag',
    'find in docs', 'upload', 'policy', 'documentation', 'index', 'cite',
    'sources', 'library',
  ],
  mars: [
    'report', 'generate document', 'summarize', 'summary', 'fetch url', 'read page',
    'fetch this', 'action', 'task', 'scrape', 'visit', 'web page', 'brief',
    'insight', 'briefing',
  ],
  agents: [
    'analyst', 'scientist', 'atlas', 'nova', 'visualize', 'visualization', 'mining',
    'cluster', 'clustering', 'k-means', 'kmeans', 'regression', 'forecast',
    'statistic', 'statistics', 'statistical', 'correlation', 'outlier', 'profile',
    'distribution', 'trend', 'model', 'classif', 'dashboard',
  ],
  core: ['what is', 'who are', 'explain', 'help', 'how does', 'status', 'hello', 'hi'],
};

const ANALYST_KEYWORDS = [
  'chart', 'visualize', 'visualization', 'dashboard', 'bi', 'business', 'graph',
  'plot', 'pie', 'bar', 'line', 'kanban', 'kpis', 'metrics',
];

const SCIENTIST_KEYWORDS = [
  'cluster', 'clustering', 'kmeans', 'k-means', 'regression', 'forecast',
  'correlation', 'outlier', 'statistic', 'statistics', 'statistical', 'mining',
  'distribution', 'skew', 'variance', 'model', 'feature',
];

function scoreText(text: string, keywords: string[]): number {
  const lower = ` ${text.toLowerCase()} `;
  let score = 0;
  for (const kw of keywords) {
    if (lower.includes(kw)) score++;
  }
  return score;
}

const URL_RE = /https?:\/\/\S+/i;

/** Explicit build/create intent on a visual object → the agents plane (ATLAS). */
const BUILD_INTENT_RE = /\b(build|create|make|compose|design|assemble|restyle|redesign)\b/i;
const VIZ_OBJECT_RE = /\b(dashboard|chart|visuali[sz]ation|graph|plot)\b/i;
/** Imperative viz verbs leading the message: "chart X as Y", "plot salaries". */
const VIZ_VERB_RE = /^\s*(chart|plot|graph|visuali[sz]e|draw|restyle)\b/i;

/** Master-agent intent → HUMAIN plane (orchestration, web, memory, multi-step). */
const HUMAIN_INTENT_RE =
  /\bhumain\b|\bmaster agent\b|\bautonomous\b|\borchestrat\w+|\bmulti[- ]step\b|\bstep by step\b|\bend[- ]to[- ]end\b|\bdeep dive\b|\bfull analysis\b|\binvestigat\w+|\bdiagnos\w+|\bweb search\b|\bsearch (the )?(web|internet|online)\b|\bgoogle\b|\blook ?up\b|\bresearch\b|\bbrowse\b|\bremember\b|\bmemoriz\w+|\bwhat do you remember\b|\bskills?\b|\btake care of\b|\bhandle (it|this|everything)\b|\bdo it all\b|\bplan and execute\b|\buse your tools\b/i;

/** Explicit sub-agent summon by codename leading the message → agents plane direct. */
const AGENT_SUMMON_LEAD_RE = /^\s*(atlas|nova)[,:\s]/i;

/** Pick the agent for an agents-plane message. */
export function pickAgent(message: string): AgentId {
  const a = scoreText(message, ANALYST_KEYWORDS);
  const s = scoreText(message, SCIENTIST_KEYWORDS);
  if (s > a) return 'scientist';
  return 'analyst';
}

/** Stage 1 only — useful for cheap pre-checks. */
export function fastRoute(message: string): RouteResult | null {
  // Master-agent lane: orchestration, live web, memory, skills, and
  // multi-step missions go straight to HUMAIN — it commands every plane.
  if (HUMAIN_INTENT_RE.test(message) && !AGENT_SUMMON_LEAD_RE.test(message)) {
    return { plane: 'humain', confidence: 0.94, router: 'fast' };
  }
  // Build-intent lane: "build a dashboard", "make it a bar chart",
  // imperative viz verbs ("chart X as Y", "plot …") → the agents plane.
  if ((BUILD_INTENT_RE.test(message) && VIZ_OBJECT_RE.test(message)) || VIZ_VERB_RE.test(message)) {
    return { plane: 'agents', confidence: 0.92, router: 'fast', agentId: 'analyst' };
  }
  const scores: { plane: Plane; score: number }[] = (Object.keys(KEYWORDS) as Plane[]).map(
    (plane) => ({ plane, score: scoreText(message, KEYWORDS[plane]) })
  );
  scores.sort((x, y) => y.score - x.score);
  const top = scores[0];
  const second = scores[1];

  if (top.score >= 2 || (top.score === 1 && (second?.score ?? 0) === 0)) {
    // URL present strongly implies a Mars fetch action unless agents won clearly.
    if (URL_RE.test(message) && top.score < 2) {
      return { plane: 'mars', confidence: 0.9, router: 'fast' };
    }
    const result: RouteResult = {
      plane: top.plane,
      confidence: Math.min(0.55 + top.score * 0.12, 0.95),
      router: 'fast',
    };
    if (top.plane === 'agents') result.agentId = pickAgent(message);
    return result;
  }
  if (top.score === 0 && URL_RE.test(message)) {
    return { plane: 'mars', confidence: 0.9, router: 'fast' };
  }
  return null;
}

interface LlmRouteShape {
  plane?: string;
  agentId?: string;
  confidence?: number;
}

/** Full two-stage routing. Never throws; worst case resolves to core. */
export async function routeIntent(message: string): Promise<RouteResult>;
export async function routeIntent(ctx: RoutingContext): Promise<ExecutionPlan>;
export async function routeIntent(input: string | RoutingContext): Promise<RouteResult | ExecutionPlan> {
  if (typeof input === 'string') {
    return routeIntentFromString(input);
  }
  return planFromRoute(input, await routeIntentFromString(input.message));
}

async function routeIntentFromString(message: string): Promise<RouteResult> {
  const fast = fastRoute(message);
  if (fast) return fast;

  try {
    const parsed = await chatJSON<LlmRouteShape>([
      {
        role: 'system',
        content:
          'You are the intent router of the MAKOS kernel. Classify the user message into exactly one plane: ' +
          '"humain" (autonomous multi-step missions, live web research, memory/skills, build-and-update requests spanning multiple systems — the master agent), ' +
          '"mercury" (a single direct SQL/data question over connected datasets), ' +
          '"venus" (knowledge base lookups, document questions, policy citations), ' +
          '"mars" (single actions: summarize pasted text, fetch one URL, generate one report), ' +
          '"agents" (specialist analysis: visualization requests, data mining, statistics, clustering, regression, forecasting — agentId "analyst" for charts/dashboards/BI, "scientist" for mining/statistics/modeling), ' +
          '"core" (general questions, system status, small talk).',
      },
      {
        role: 'user',
        content: `Message: "${message}"\n\nReturn JSON: {"plane": "...", "agentId": "analyst"|"scientist"|null, "confidence": 0..1}`,
      },
    ]);

    if (parsed?.plane) {
      const plane = (
        ['humain', 'mercury', 'venus', 'mars', 'agents', 'core'] as string[]
      ).includes(parsed.plane)
        ? (parsed.plane as Plane)
        : 'core';
      const confidence =
        typeof parsed.confidence === 'number' && parsed.confidence > 0 && parsed.confidence <= 1
          ? parsed.confidence
          : 0.75;
      const result: RouteResult = { plane, confidence, router: 'llm' };
      if (plane === 'agents') {
        result.agentId =
          parsed.agentId === 'scientist' || parsed.agentId === 'analyst'
            ? parsed.agentId
            : pickAgent(message);
      }
      return result;
    }
  } catch (err) {
    console.error('[makos:router] LLM routing failed:', err instanceof Error ? err.message : err);
  }

  return { plane: 'core', confidence: 0.4, router: 'llm' };
}

// ── Routing context + execution planning (the CoreEngine entry lane) ─────────

/** Everything the planner needs to bind a route to concrete resources. */
export interface RoutingContext {
  threadId: string;
  workspaceId: string;
  message: string;
  /** Recent conversation turns (telemetry + context for the planner). */
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** First connected datasource in the workspace — bound to mercury steps. */
  defaultDatasourceId: string | null;
  /** Workspace RAG settings snapshot (venus steps honor topK). */
  workspace: {
    slug: string;
    chunkStrategy: string;
    topK: number;
  } | null;
  /** Topics from recent turns (plan rationale telemetry). */
  recentTopics: string[];
}

/**
 * Assemble the routing context for a thread: recent history, the workspace's
 * default datasource and RAG settings. Never throws — missing resources just
 * leave the corresponding context slots empty.
 */
export async function buildRoutingContext(args: {
  threadId: string;
  workspaceId: string;
  message: string;
}): Promise<RoutingContext> {
  const [historyRows, workspace, datasource] = await Promise.all([
    db.message
      .findMany({
        where: { threadId: args.threadId, role: { in: ['user', 'assistant'] } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { role: true, content: true },
      })
      .catch(() => [] as Array<{ role: string; content: string }>),
    db.workspace.findUnique({
      where: { id: args.workspaceId },
      select: { slug: true, chunkStrategy: true, topK: true },
    }),
    db.dataSource.findFirst({
      where: { workspaceId: args.workspaceId, status: 'connected' },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    }),
  ]);

  const history = historyRows
    .reverse()
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content.slice(0, 500) }));

  return {
    threadId: args.threadId,
    workspaceId: args.workspaceId,
    message: args.message,
    history,
    defaultDatasourceId: datasource?.id ?? null,
    workspace: workspace
      ? {
          slug: workspace.slug,
          chunkStrategy: workspace.chunkStrategy,
          topK: workspace.topK,
        }
      : null,
    recentTopics: history.slice(-3).map((m) => m.content.slice(0, 80)),
  };
}

const URL_RE_CTX = /https?:\/\/\S+/i;

/** Deterministic step id for a plan. */
function stepId(planId: string, index: number): string {
  return `${planId}_s${index}`;
}

/**
 * Expand a RouteResult into a concrete ExecutionPlan: capability selection,
 * resource binding (datasource, URLs) and plan telemetry. Agent-plane intents
 * compose through the core organism (the live kernel path delegates to the
 * analyst/scientist specialists).
 */
function planFromRoute(ctx: RoutingContext, route: RouteResult): ExecutionPlan {
  const planId = `plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const steps: PlanStep[] = [];
  let primaryPlane: ExecutionPlan['primaryPlane'] = 'core';
  let rationale = `Routed via ${route.router} router (confidence ${route.confidence.toFixed(2)}).`;

  switch (route.plane) {
    case 'mercury': {
      if (ctx.defaultDatasourceId) {
        primaryPlane = 'mercury';
        rationale += ' Business question over live data → Mercury analysis pipeline.';
        steps.push({
          id: stepId(planId, 1),
          plane: 'mercury',
          capability: 'mercury.analyze',
          label: '☿ Mercury · natural-language SQL analysis',
          input: { sourceId: ctx.defaultDatasourceId, question: ctx.message },
          status: 'idle',
        });
      } else {
        rationale += ' No connected datasource in this workspace — answered conversationally.';
        steps.push({
          id: stepId(planId, 1),
          plane: 'core',
          capability: 'core.chat',
          label: '◉ Core · conversational answer',
          input: { message: ctx.message },
          status: 'idle',
        });
      }
      break;
    }
    case 'venus': {
      primaryPlane = 'venus';
      rationale += ' Knowledge question → grounded retrieval with citations.';
      steps.push({
        id: stepId(planId, 1),
        plane: 'venus',
        capability: 'venus.chat',
        label: '♀ Venus · grounded knowledge answer',
        input: { message: ctx.message },
        status: 'idle',
      });
      break;
    }
    case 'mars': {
      const url = ctx.message.match(URL_RE_CTX)?.[0];
      if (url) {
        primaryPlane = 'mars';
        rationale += ' URL detected → live browser fetch + extraction.';
        steps.push({
          id: stepId(planId, 1),
          plane: 'mars',
          capability: 'mars.browser',
          label: '♂ Mars · fetch & read page',
          input: { url },
          status: 'idle',
        });
      } else if (/\b(report|document|website|generate|write|draft|build)\b/i.test(ctx.message)) {
        primaryPlane = 'mars';
        rationale += ' Generation intent → Mars document pipeline.';
        steps.push({
          id: stepId(planId, 1),
          plane: 'mars',
          capability: 'mars.generate',
          label: '♂ Mars · generate artifact',
          input: { kind: 'report', brief: ctx.message },
          status: 'idle',
        });
      } else {
        rationale += ' Generic action intent without a URL — answered conversationally.';
        steps.push({
          id: stepId(planId, 1),
          plane: 'core',
          capability: 'core.chat',
          label: '◉ Core · conversational answer',
          input: { message: ctx.message },
          status: 'idle',
        });
      }
      break;
    }
    case 'agents': {
      rationale += ` Specialist intent (${route.agentId ?? 'analyst'}) — composed through the core organism.`;
      steps.push({
        id: stepId(planId, 1),
        plane: 'core',
        capability: 'core.chat',
        label: `◉ Core · specialist composition${route.agentId ? ` (${route.agentId})` : ''}`,
        input: { message: ctx.message },
        status: 'idle',
      });
      break;
    }
    default: {
      steps.push({
        id: stepId(planId, 1),
        plane: 'core',
        capability: 'core.chat',
        label: '◉ Core · conversational answer',
        input: { message: ctx.message },
        status: 'idle',
      });
    }
  }

  return {
    id: planId,
    threadId: ctx.threadId,
    primaryPlane,
    confidence: route.confidence,
    matchedKeywords: [],
    usedLlmClassifier: route.router === 'llm',
    steps,
    parallel: false,
    rationale,
    createdAt: new Date().toISOString(),
  };
}
