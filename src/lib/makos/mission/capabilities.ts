/**
 * Capability registry - the Kernel's unit of composition.
 *
 * Every capability is a versioned manifest (id, operations, input/output
 * contract, risk tier, plane, runtime pointer) bound to a real MAKOS plane
 * function. Executors dispatch through the HUMAIN tool belt, which is itself
 * wired to Mercury (SQL), Venus (RAG), Mars (web/actions/reports), ATLAS
 * (viz) and NOVA (data science) - so a mission node executes through the
 * same governed tool surface the master agent uses. No new authority is
 * created: capability metadata never grants anything; the mission's risk
 * ceiling and node risk tiers are enforced at execution time.
 */
import type { ToolArgs, ToolOutput } from '@/lib/makos/agents/tools';
import { dispatchTool } from '@/lib/humain/registry';
import '@/lib/humain/tools'; // registers the tool belt on load

export type CapabilityPlane =
  | 'mercury'
  | 'venus'
  | 'mars'
  | 'humain'
  | 'atlas'
  | 'nova'
  | 'kernel';

export interface CapabilityManifest {
  id: string;
  version: string;
  name: string;
  plane: CapabilityPlane;
  description: string;
  /** The HUMAIN tool this capability executes through. */
  toolId: string;
  /** Tool argument hints for the planner. */
  argsHint: string;
  riskTier: 'R0' | 'R1' | 'R2';
  produces: ('text' | 'table' | 'chart' | 'report' | 'metrics')[];
}

/** The registered capability lane available to mission plans. */
export const CAPABILITIES: CapabilityManifest[] = [
  {
    id: 'cap_data_query',
    version: '1.0.0',
    name: 'Governed SQL Query',
    plane: 'mercury',
    description: 'Run a read-only SQL query against the connected company ledgers and datasets.',
    toolId: 'sql_query',
    argsHint: 'sql (read-only SELECT)',
    riskTier: 'R0',
    produces: ['table', 'text'],
  },
  {
    id: 'cap_dataset_digest',
    version: '1.0.0',
    name: 'Dataset Digest',
    plane: 'mercury',
    description: 'List connected datasets with schemas and row counts for orientation.',
    toolId: 'dataset_digest',
    argsHint: '(no args)',
    riskTier: 'R0',
    produces: ['text'],
  },
  {
    id: 'cap_knowledge_search',
    version: '1.0.0',
    name: 'Knowledge Retrieval',
    plane: 'venus',
    description: 'Hybrid retrieval over the indexed knowledge base with citations.',
    toolId: 'knowledge_search',
    argsHint: 'query, topK?',
    riskTier: 'R0',
    produces: ['text'],
  },
  {
    id: 'cap_web_research',
    version: '1.0.0',
    name: 'External Research (Spider)',
    plane: 'mars',
    description: 'Search the live web and extract readable pages for current information.',
    toolId: 'web_search',
    argsHint: 'query, limit?',
    riskTier: 'R0',
    produces: ['text'],
  },
  {
    id: 'cap_page_extract',
    version: '1.0.0',
    name: 'Page Extraction (Spider)',
    plane: 'mars',
    description: 'Read up to 5 web pages and return their readable text.',
    toolId: 'web_extract',
    argsHint: 'urls[]',
    riskTier: 'R0',
    produces: ['text'],
  },
  {
    id: 'cap_chart_build',
    version: '1.0.0',
    name: 'Chart Build (ATLAS)',
    plane: 'atlas',
    description: 'Dispatch a visualization goal to ATLAS - builds chart artifacts from live data.',
    toolId: 'dispatch_agent',
    argsHint: '{"agent":"atlas","goal":"chart mission in natural language"}',
    riskTier: 'R1',
    produces: ['chart'],
  },
  {
    id: 'cap_report',
    version: '1.0.0',
    name: 'Formal Report',
    plane: 'mars',
    description: 'Assemble a formal multi-section report artifact with key metrics.',
    toolId: 'generate_report',
    argsHint: 'title, sections[{heading,body}], key_metrics[{label,value}]',
    riskTier: 'R1',
    produces: ['report', 'metrics'],
  },
  {
    id: 'cap_analysis',
    version: '1.0.0',
    name: 'Autonomous Analysis (HUMAIN)',
    plane: 'humain',
    description:
      'Delegate a bounded analysis subtask to the master agent loop - it may chain the permitted tools itself.',
    toolId: 'delegate_task',
    argsHint: 'tasks[{goal}]',
    riskTier: 'R1',
    produces: ['text'],
  },
  {
    id: 'cap_agent_task',
    version: '1.1.0',
    name: 'AI Employee Dispatch',
    plane: 'humain',
    description:
      'Dispatch the node to a real AI HQ employee. The employee plans, runs its permitted tools (data, knowledge, web, files, browser), and returns a complete governed result.',
    toolId: 'run_employee',
    argsHint: 'goal, employee? (name/title - auto-picks best), totalSteps?',
    riskTier: 'R1',
    produces: ['text', 'report'],
  },
  {
    id: 'cap_super_rag',
    version: '1.0.0',
    name: 'Grounded Answer (Super RAG)',
    plane: 'venus',
    description:
      'Answer through the full retrieval pipeline - five lanes, RRF fusion, verification - with citations. Current and grounded.',
    toolId: 'super_rag',
    argsHint: 'question',
    riskTier: 'R0',
    produces: ['text'],
  },
];

export function capabilityById(id: string): CapabilityManifest | undefined {
  return CAPABILITIES.find((c) => c.id === id);
}

/** Render the capability catalog for the planner prompt. */
export function renderCapabilityCatalog(): string {
  return CAPABILITIES.map(
    (c) =>
      `- ${c.id} (${c.name}, plane ${c.plane}, risk ${c.riskTier}, tool ${c.toolId}) - ${c.description} | args: ${c.argsHint}`
  ).join('\n');
}

export interface CapabilityRunResult {
  ok: boolean;
  summary: string;
  artifacts: { type: string; title: string; [k: string]: unknown }[];
  durationMs: number;
}

/** Execute one capability with the given tool args (single dispatch surface). */
export async function runCapability(
  manifest: CapabilityManifest,
  args: ToolArgs
): Promise<CapabilityRunResult> {
  const t0 = Date.now();
  const outcome = await dispatchTool({ name: manifest.toolId, args, callId: `cap-${manifest.id}` });
  const artifacts = (outcome.artifacts ?? []).map((a) => ({
    ...(a as unknown as Record<string, unknown>),
    type: String((a as unknown as Record<string, unknown>).type ?? 'text'),
    title: String((a as unknown as Record<string, unknown>).title ?? manifest.name),
  }));
  return {
    ok: outcome.ok,
    summary: outcome.summary,
    artifacts,
    durationMs: Date.now() - t0,
  };
}
