// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/mcp-host.ts — MCP (Model Context Protocol) host.
// MAKOS exposes its plane capabilities as MCP tools so ANY MCP-enabled client
// (Claude Desktop, IDEs, external agents) can drive the whole organism.
// Implements the JSON-RPC 2.0 surface: tools/list + tools/call.
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { mercuryEngine } from '../mercury/engine';
import { venusEngine } from '../venus/engine';
import { marsEngine } from '../mars/engine';
import { audit } from './security';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, { type: string; description: string; [k: string]: unknown }>;
    required?: string[];
  };
  plane: string;
}

/** The canonical MAKOS MCP tool surface (master-prompt §5.5). */
export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'makos_data_query',
    description: 'Execute read-only SQL against a connected MAKOS data source.',
    plane: 'mercury',
    inputSchema: {
      type: 'object',
      properties: {
        sourceId: { type: 'string', description: 'Data source UUID' },
        sql: { type: 'string', description: 'SELECT statement to execute' },
      },
      required: ['sourceId', 'sql'],
    },
  },
  {
    name: 'makos_data_analyze',
    description: 'Natural-language analytics: question → SQL → result → narrative.',
    plane: 'mercury',
    inputSchema: {
      type: 'object',
      properties: {
        sourceId: { type: 'string', description: 'Data source UUID' },
        question: { type: 'string', description: 'Business question in natural language' },
      },
      required: ['sourceId', 'question'],
    },
  },
  {
    name: 'makos_data_schema',
    description: 'Introspect a data source: tables, columns, row counts, samples.',
    plane: 'mercury',
    inputSchema: {
      type: 'object',
      properties: { sourceId: { type: 'string', description: 'Data source UUID' } },
      required: ['sourceId'],
    },
  },
  {
    name: 'makos_knowledge_query',
    description: 'Hybrid RAG retrieval over a workspace knowledge base.',
    plane: 'venus',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceSlug: { type: 'string', description: 'Workspace slug (namespace)' },
        query: { type: 'string', description: 'Search query' },
        topK: { type: 'number', description: 'Maximum hits (default 5)' },
      },
      required: ['workspaceSlug', 'query'],
    },
  },
  {
    name: 'makos_knowledge_ingest',
    description: 'Ingest a text document into a workspace knowledge base.',
    plane: 'venus',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string', description: 'Workspace UUID' },
        filename: { type: 'string', description: 'Logical filename (with extension)' },
        content: { type: 'string', description: 'Plain-text content' },
        title: { type: 'string', description: 'Optional title override' },
      },
      required: ['workspaceId', 'filename', 'content'],
    },
  },
  {
    name: 'makos_action_file',
    description: 'File operations inside the jailed Mars workspace (list/read/write/move/delete).',
    plane: 'mars',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', description: 'list | read | write | append | delete | move | copy | mkdir' },
        path: { type: 'string', description: 'Jail-relative path' },
        content: { type: 'string', description: 'Content for write/append' },
        destination: { type: 'string', description: 'Destination for move/copy' },
      },
      required: ['op', 'path'],
    },
  },
  {
    name: 'makos_action_sandbox',
    description: 'Execute JavaScript in the guarded sandbox (no network / fs / process).',
    plane: 'mars',
    inputSchema: {
      type: 'object',
      properties: { code: { type: 'string', description: 'JavaScript source to run' } },
      required: ['code'],
    },
  },
  {
    name: 'makos_action_browser',
    description: 'Navigate to a URL and return its structured state (title, headings, links, excerpt).',
    plane: 'mars',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'http(s) URL to visit' } },
      required: ['url'],
    },
  },
  {
    name: 'makos_action_generate',
    description: 'Generate a document / report / website into the Mars workspace.',
    plane: 'mars',
    inputSchema: {
      type: 'object',
      properties: {
        brief: { type: 'string', description: 'What to generate' },
        kind: { type: 'string', description: 'report | document | website' },
        title: { type: 'string', description: 'Optional title' },
      },
      required: ['brief', 'kind'],
    },
  },
  {
    name: 'makos_action_perceive',
    description: 'Analyze a screenshot / UI image (base64) — elements, actions, text.',
    plane: 'mars',
    inputSchema: {
      type: 'object',
      properties: {
        base64: { type: 'string', description: 'Base64-encoded image data' },
        question: { type: 'string', description: 'Optional focus question' },
      },
      required: ['base64'],
    },
  },
  {
    name: 'makos_mdrc_task_create',
    description: 'Create a governed reasoning task (goal → validated plan → verified execution). READ+EXECUTE: creates task records; execution is policy-gated.',
    plane: 'mdrc',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Human title for the task' },
        domainKey: { type: 'string', description: 'Knowledge domain (default: procurement)' },
        goalPredicate: { type: 'string', description: 'Target predicate, e.g. audit.completed' },
        goalArgs: { type: 'string', description: 'JSON object of goal arguments (e.g. {"period":"2026-12"})' },
        run: { type: 'boolean', description: 'When true, plan + execute + verify immediately' },
      },
      required: ['title', 'goalPredicate'],
    },
  },
  {
    name: 'makos_mdrc_task_status',
    description: 'Read a reasoning task: status, plan graph, execution steps, verification results. READ-ONLY.',
    plane: 'mdrc',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'The MDRC task id' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'makos_mdrc_knowledge_query',
    description: 'Query typed knowledge facts (with truth status, evidence refs, temporal validity). READ-ONLY.',
    plane: 'mdrc',
    inputSchema: {
      type: 'object',
      properties: {
        domainKey: { type: 'string', description: 'Knowledge domain' },
        subject: { type: 'string', description: 'Optional subject entity URI' },
        predicate: { type: 'string', description: 'Optional class.predicate filter' },
      },
    },
  },
  {
    name: 'makos_mdrc_reasoning_evaluate',
    description: 'Run the deterministic expert system (forward chain) over a domain. READ-ONLY inference; no side effects.',
    plane: 'mdrc',
    inputSchema: {
      type: 'object',
      properties: {
        domainKey: { type: 'string', description: 'Knowledge domain' },
      },
    },
  },
  {
    name: 'makos_mdrc_plan_preview',
    description: 'Compile a goal into a validated task DAG without executing it. READ-ONLY.',
    plane: 'mdrc',
    inputSchema: {
      type: 'object',
      properties: {
        domainKey: { type: 'string', description: 'Knowledge domain' },
        goalPredicate: { type: 'string', description: 'Target predicate' },
        goalArgs: { type: 'string', description: 'JSON object of goal arguments' },
      },
      required: ['goalPredicate'],
    },
  },
  {
    name: 'makos_mdrc_capability_list',
    description: 'List registered capabilities with risk class, autonomy level and permissions. READ-ONLY.',
    plane: 'mdrc',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'makos_mdrc_trace_get',
    description: 'Fetch the append-only decision trace for a task (intake → knowledge → rules → execution → verification). READ-ONLY.',
    plane: 'mdrc',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'The MDRC task id' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'makos_mctx_query_context',
    description: 'Query the compiled .mctx context artifact and build a token-budgeted, source-traceable context bundle (smallest sufficient evidence with locators, omissions and an expansion handle). READ-ONLY.',
    plane: 'venus',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Natural-language query or symbol name' },
        profileId: { type: 'string', description: 'Context profile (general_qa | coding | architecture | document_research | agent_handoff)' },
        tokenBudget: { type: 'number', description: 'Maximum context tokens (default 4000)' },
        audience: { type: 'string', description: 'operator | agent (agents never see private knowledge)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'makos_mctx_expand_context',
    description: 'Expand an opaque handle returned by a context bundle to deeper, exact source evidence. Re-applies the caller current visibility. READ-ONLY.',
    plane: 'venus',
    inputSchema: {
      type: 'object',
      properties: {
        handle: { type: 'string', description: 'The expand_handle from a previous context bundle' },
        additionalBudget: { type: 'number', description: 'Extra tokens for the expansion (default 2000)' },
        audience: { type: 'string', description: 'operator | agent' },
      },
      required: ['handle'],
    },
  },
  {
    name: 'makos_mctx_list_workspace_map',
    description: 'List the compiled context sources (L0 workspace map): URIs, kinds, visibility, unit/chunk counts. READ-ONLY.',
    plane: 'venus',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max sources to return (default 50)' },
      },
    },
  },
  {
    name: 'makos_mctx_get_compile_status',
    description: 'Inspect the .mctx artifact: format identity, active generation, corpus counts and extractor/compile health. READ-ONLY.',
    plane: 'venus',
    inputSchema: { type: 'object', properties: {} },
  },
];

/** JSON-RPC 2.0 handler for the MCP surface. */
export async function handleMcpRpc(body: {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}): Promise<{ jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string } }> {
  const { method, params = {}, id = null } = body;
  try {
    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            serverInfo: { name: 'MAKOS MCP Host', version: '1.0.0' },
            capabilities: { tools: { listChanged: false } },
          },
        };
      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS.map((t) => ({
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
              _makosPlane: t.plane,
            })),
          },
        };
      case 'tools/call': {
        const name = String(params.name ?? '');
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const tool = MCP_TOOLS.find((t) => t.name === name);
        if (!tool) {
          return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } };
        }
        const callStartedAt = Date.now();
        let output: unknown;
        let invokeError: string | undefined;
        try {
          output = await invokeMcpTool(name, args);
        } catch (err) {
          invokeError = err instanceof Error ? err.message : String(err);
          output = { error: invokeError };
        }
        const durationMs = Date.now() - callStartedAt;
        await trackToolUsage(name);
        // the orchestration-plane tool-invocation ledger DNA: every tools/call is recorded
        // so the Observatory can replay the MCP history with timing + results.
        await audit({
          plane: tool.plane as 'core' | 'mercury' | 'venus' | 'mars',
          action: 'mcp.invoke',
          resourceType: 'mcp_tool',
          resourceId: name,
          status: invokeError ? 'error' : 'ok',
          details: {
            tool: name,
            durationMs,
            args: truncateJson(args, 600),
            resultPreview: truncateJson(output, 900),
          },
        });
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
            isError: (output as { error?: string }).error !== undefined,
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
    }
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
    };
  }
}

async function trackToolUsage(name: string): Promise<void> {
  try {
    await db.tool.update({
      where: { slug: name },
      data: { usageCount: { increment: 1 } },
    });
  } catch {
    /* telemetry only */
  }
}

/** Compact a value for audit storage — JSON with a hard length ceiling. */
function truncateJson(value: unknown, maxChars: number): string {
  try {
    const json = JSON.stringify(value);
    if (json === undefined) return 'undefined';
    return json.length <= maxChars ? json : `${json.slice(0, maxChars)}…`;
  } catch {
    return '[unserializable]';
  }
}

async function invokeMcpTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'makos_data_query':
      return mercuryEngine.query(String(args.sourceId), String(args.sql));
    case 'makos_data_analyze':
      return mercuryEngine.analyze({
        sourceId: String(args.sourceId),
        question: String(args.question),
        workspaceId: args.workspaceId ? String(args.workspaceId) : undefined,
      });
    case 'makos_data_schema':
      return mercuryEngine.schemaInspect(String(args.sourceId));
    case 'makos_knowledge_query': {
      const workspace = await db.workspace.findUnique({ where: { slug: String(args.workspaceSlug) } });
      if (!workspace) throw new Error('Workspace not found');
      return venusEngine.query({
        workspaceSlug: workspace.slug,
        workspaceId: workspace.id,
        query: String(args.query),
        topN: typeof args.topK === 'number' ? args.topK : undefined,
      });
    }
    case 'makos_knowledge_ingest':
      return venusEngine.ingest({
        workspaceId: String(args.workspaceId),
        filename: String(args.filename),
        content: String(args.content),
        titleOverride: args.title ? String(args.title) : undefined,
        sourceType: 'text',
      });
    case 'makos_action_file':
      return marsEngine.file({
        op: String(args.op) as never,
        path: String(args.path),
        content: args.content ? String(args.content) : undefined,
        destination: args.destination ? String(args.destination) : undefined,
      });
    case 'makos_action_sandbox':
      return marsEngine.sandbox({ code: String(args.code) });
    case 'makos_action_browser':
      return marsEngine.browserNavigate({ url: String(args.url) });
    case 'makos_action_generate':
      return marsEngine.generate({
        brief: String(args.brief),
        kind: String(args.kind) as 'report' | 'document' | 'website',
        title: args.title ? String(args.title) : undefined,
      });
    case 'makos_action_perceive':
      return marsEngine.perceive({
        base64: String(args.base64),
        question: args.question ? String(args.question) : undefined,
      });
    case 'makos_mdrc_task_create': {
      const goalArgs = (() => {
        try {
          return JSON.parse(String(args.goalArgs ?? '{}')) as Record<string, string>;
        } catch {
          return {} as Record<string, string>;
        }
      })();
      const { createTask, runTask, planTask } = await import('../mdrc/api');
      const task = await createTask({
        title: String(args.title),
        domainKey: String(args.domainKey ?? 'procurement'),
        goalPredicate: String(args.goalPredicate),
        goalArgs,
      });
      if (args.run === true) {
        return runTask(task.id);
      }
      const plan = await planTask(task.id).catch(() => null);
      return { task, plan };
    }
    case 'makos_mdrc_task_status': {
      const { getTaskView } = await import('../mdrc/api');
      return getTaskView(String(args.taskId));
    }
    case 'makos_mdrc_knowledge_query': {
      const { queryFacts } = await import('../mdrc/facts');
      return queryFacts({
        domainKey: String(args.domainKey ?? 'procurement'),
        subject: args.subject ? String(args.subject) : undefined,
        predicate: args.predicate ? String(args.predicate) : undefined,
        limit: 100,
      });
    }
    case 'makos_mdrc_reasoning_evaluate': {
      const { runForwardChain } = await import('../mdrc/rules/engine');
      const chain = await runForwardChain({ domainKey: String(args.domainKey ?? 'procurement') });
      return {
        runId: chain.runId,
        firedRules: chain.firedRules,
        derivedFactIds: chain.derivedFactIds,
        gaps: chain.gaps,
        durationMs: chain.durationMs,
      };
    }
    case 'makos_mdrc_plan_preview': {
      const { planTask, createTask } = await import('../mdrc/api');
      const goalArgs = (() => {
        try {
          return JSON.parse(String(args.goalArgs ?? '{}')) as Record<string, string>;
        } catch {
          return {} as Record<string, string>;
        }
      })();
      const draft = await createTask({
        title: `Preview — ${String(args.goalPredicate)}`,
        domainKey: String(args.domainKey ?? 'procurement'),
        goalPredicate: String(args.goalPredicate),
        goalArgs,
      });
      return planTask(draft.id);
    }
    case 'makos_mdrc_capability_list': {
      const { listCapabilities } = await import('../mdrc/capabilities/registry');
      return (await listCapabilities()).map((c) => ({
        key: c.key,
        label: c.label,
        kind: c.kind,
        riskClass: c.riskClass,
        autonomyLevel: c.autonomyLevel,
        deterministic: c.deterministic,
      }));
    }
    case 'makos_mdrc_trace_get': {
      const { getTaskTrace, verifyTraceChain } = await import('../mdrc/trace');
      const task = await db.mdrcTask.findUnique({ where: { id: String(args.taskId) } });
      if (!task) throw new Error('task not found');
      const [events, integrity] = await Promise.all([
        getTaskTrace(task.id, task.workspaceId),
        verifyTraceChain(task.id),
      ]);
      return { events, integrity };
    }
    case 'makos_mctx_query_context': {
      const { queryContext } = await import('../mctx/service');
      const bundle = queryContext({
        query: String(args.query),
        profileId: args.profileId ? String(args.profileId) : undefined,
        tokenBudget: typeof args.tokenBudget === 'number' ? args.tokenBudget : undefined,
        audience: args.audience === 'agent' ? 'agent' : 'operator',
      });
      return {
        contextId: bundle.contextId,
        status: bundle.status,
        tokenAccounting: bundle.tokenAccounting,
        candidateCount: bundle.candidateCount,
        includedCount: bundle.includedCount,
        omissions: bundle.omissions,
        expandHandle: bundle.expandHandle,
        items: bundle.items.map((i) => ({
          title: i.title,
          kind: i.kind,
          level: i.level,
          locator: i.source.locatorText,
          uri: i.source.uri,
          revision: i.source.sourceRevisionId,
          tokens: i.tokenCount,
          reasons: i.retrieval.reasons,
          content: i.content,
        })),
        rendered: bundle.rendered,
      };
    }
    case 'makos_mctx_expand_context': {
      const { expandHandle } = await import('../mctx/service');
      const bundle = expandHandle(String(args.handle), {
        additionalBudget: typeof args.additionalBudget === 'number' ? args.additionalBudget : undefined,
        audience: args.audience === 'agent' ? 'agent' : 'operator',
      });
      return {
        contextId: bundle.contextId,
        status: bundle.status,
        tokenAccounting: bundle.tokenAccounting,
        items: bundle.items.map((i) => ({
          title: i.title,
          locator: i.source.locatorText,
          uri: i.source.uri,
          tokens: i.tokenCount,
          content: i.content,
        })),
        rendered: bundle.rendered,
      };
    }
    case 'makos_mctx_list_workspace_map': {
      const { listSources } = await import('../mctx/service');
      const limit = typeof args.limit === 'number' ? Math.min(200, Math.max(1, args.limit)) : 50;
      return listSources(limit);
    }
    case 'makos_mctx_get_compile_status': {
      const { mctxStatus } = await import('../mctx/service');
      return mctxStatus();
    }
    default:
      throw new Error(`Unhandled tool: ${name}`);
  }
}

/** Sync MCP tools into the Tool registry table (admin visibility). */
export async function ensureMcpToolsRegistered(): Promise<void> {
  for (const tool of MCP_TOOLS) {
    await db.tool.upsert({
      where: { slug: tool.name },
      create: {
        slug: tool.name,
        name: tool.name.replace(/^makos_/, '').replace(/_/g, ' '),
        description: tool.description,
        plane: tool.plane,
        kind: 'mcp',
        schemaJson: JSON.stringify(tool.inputSchema),
        isBuiltin: true,
        enabled: true,
      },
      update: { description: tool.description, schemaJson: JSON.stringify(tool.inputSchema) },
    });
  }
}
