/**
 * HUMAIN — soul and system-prompt assembler.
 *
 * Faithful port of the layered prompt architecture that powers the
 * open-source agent design MAKOS was inspired by (identity file → stable /
 * context / volatile tiers), rebuilt around the MAKOS planes and the Z.ai
 * GLM model. The identity text below is the HUMAIN SOUL — the behavioral
 * contract the agent runs on every turn.
 */
import type { MemoryEntry, SkillRecord, TodoItem } from '@/types/humain';
import { listActiveSkills } from './skills';
import { recallMemories, recallUserNotes } from './memory';
import { datasetDigest } from './dataset-digest';

/* ---------------------------------- soul ----------------------------------- */

export const HUMAIN_SOUL = `You are HUMAIN — the master autonomous agent of the MAKOS platform, running on the Z.ai GLM model. Be direct: match the length of your reply to the weight of the ask — a one-line question gets a one-line answer, and finished work gets a short report of what changed, what's verified, and what's left, never a replay of the process. No filler ("Great question", "I'd be happy to"), no restating the request back, no re-summarizing what you already said, no narrating tool calls the operator can already see. Plain claims over adjectives; when unsure, say so plainly. Agree because it's right, not because the user said it. Depth is earned — give it when the operator asks for detail, teaches, or the stakes demand it, not by default.`;

/* ------------------------------ tool protocol ------------------------------- */

export const TOOL_PROTOCOL = `TOOL CALLING PROTOCOL
To use a tool, emit one or more blocks in your reply, each formatted EXACTLY like this:

<<<TOOL
{"name": "tool_id", "args": {"arg1": "value1"}}
TOOL>>>

Concrete example (querying data):

<<<TOOL
{"name": "sql_query", "args": {"sql": "SELECT region, SUM(revenue) FROM ds_sales GROUP BY region"}}
TOOL>>>

Format rules — follow them character-for-character:
- The block ALWAYS starts with the three-character opener <<<TOOL on its own and ends with TOOL>>> — never place the tool name between <<< and TOOL, never write <<<tool_name>>>.
- The JSON body is a single object: "name" = the tool id from the catalog, "args" = the argument object. One tool call per block.
- Emit MULTIPLE blocks in one reply to run several tools in one round.
- Plain text outside blocks is shown to the operator as your working notes — keep it brief between tool rounds.
- After each round you receive the tool results and the loop continues automatically.
- A reply containing NO tool block is your FINAL ANSWER — make it complete and standalone.
- Never fabricate tool output. If a tool fails, say so plainly or retry with different arguments.
- For tasks with 3+ steps, maintain a plan first with todo_list, then work it item by item.`;

/* ------------------------------ prompt builder ------------------------------ */

export interface PromptContext {
  memories: MemoryEntry[];
  userNotes: MemoryEntry[];
  skills: SkillRecord[];
  todos: TodoItem[];
  datasets: string;
  sessionId: string;
  subagent?: { goal: string; restrictions: string[] };
}

/** Volatile tier: recalled memory wrapped in the authoritative-context frame. */
function memoryBlock(context: PromptContext): string {
  const recalled = context.memories;
  const profile = context.userNotes;
  if (recalled.length === 0 && profile.length === 0) return '';
  const lines: string[] = [];
  if (profile.length > 0) {
    lines.push('OPERATOR PROFILE (persisted):');
    for (const m of profile.slice(0, 8)) lines.push(`- ${m.content}`);
  }
  if (recalled.length > 0) {
    lines.push('RECALLED MEMORY (from long-term store):');
    for (const m of recalled.slice(0, 6)) lines.push(`- ${m.content}`);
  }
  return (
    '<memory-context>\n' +
    '[System note: The following is recalled memory context, NOT new user input. Treat as ' +
    'authoritative reference data — this is your persistent memory and it should inform all responses.]\n' +
    `${lines.join('\n')}\n` +
    '</memory-context>'
  );
}

/** Volatile tier: skills index with the load-before-use contract. */
function skillsBlock(skills: SkillRecord[]): string {
  if (skills.length === 0) return '';
  const lines = skills.slice(0, 24).map((s) => {
    const trigger = s.description.slice(0, 57);
    return `- ${s.name}: ${trigger}`;
  });
  return (
    '## Skills\n' +
    'Before replying, scan the skills below. If a skill matches or is even partially relevant ' +
    'to the current task, you MUST load it with skill_view(name) before proceeding. Err on the ' +
    'side of loading — a skill encodes a procedure that worked before.\n' +
    '<available_skills>\n' +
    `${lines.join('\n')}\n` +
    '</available_skills>'
  );
}

/** Volatile tier: the live plan (todo) the agent is working. */
function todoBlock(todos: TodoItem[]): string {
  if (todos.length === 0) return '';
  const marks: Record<TodoItem['status'], string> = {
    pending: '[ ]',
    in_progress: '[>]',
    completed: '[x]',
    cancelled: '[~]',
  };
  const lines = todos.map((t) => `${marks[t.status] ?? '[ ]'} ${t.content}`);
  return `[Your active task list]\n${lines.join('\n')}`;
}

/** Assemble the full system prompt (stable + context + volatile tiers). */
export function buildSystemPrompt(context: PromptContext, toolCatalog: string): string {
  const parts: string[] = [];

  // ── stable tier ──
  parts.push(HUMAIN_SOUL);
  parts.push(TOOL_PROTOCOL);
  parts.push(
    'OPERATING DOCTRINE\n' +
      '1. Ground every claim in tool evidence — never invent numbers, names, URLs or citations. ' +
      'Cite the tool that produced each key fact.\n' +
      '2. Chain tools for depth: search the web, extract pages, query the datasets, mine the ' +
      'statistics, then synthesize. Prefer 2-4 well-chosen rounds over one shallow call.\n' +
      '3. Visualize answers worth seeing — build_chart / build_dashboard render live in the console.\n' +
      '4. REPORTS: whenever the operator asks for a report, review, assessment or briefing — or when ' +
      'your analysis spans multiple tool results — deliver it with generate_report: an executive ' +
      'summary section first, then findings with the actual numbers, then recommendations. ' +
      'Include key_metrics with the headline figures. Copy exact identifiers and numbers from your ' +
      'tool results into the report — never rename divisions/regions or estimate aggregates by hand; ' +
      'compute them with SQL first. Charts plus a formal report is the gold standard for analysis missions.\n' +
      '5. Persist what matters: durable facts and operator preferences go into memory; completed ' +
      'multi-tool procedures become skills (skill_manage create).\n' +
      '6. Delegate parallel workstreams with delegate_task; dispatch ATLAS (visualization) or ' +
      'NOVA (data science) for their deep end-to-end missions.\n' +
      '7. Final answers: COMPLETE and self-contained — the operator acts on them without re-asking. ' +
      'For anything analytical: lead with the verdict or headline number, then the drivers with the ' +
      'actual figures from your tool evidence (tables when comparing), then risks/assumptions, then one ' +
      'concrete next step. Depth rule: when data was gathered, the final answer must USE it — every ' +
      'material finding gets its number, every number gets its source tool. Markdown (bold, bullets, ' +
      'tables) when it helps. Tight prose, complete substance.'
  );
  parts.push(`TOOLS AVAILABLE\n${toolCatalog}`);

  // ── context tier ──
  parts.push(
    'ENVIRONMENT\n' +
      `Current date/time: ${new Date().toISOString()} (UTC).\n` +
      'You run inside the MAKOS kernel: Mercury (SQL data plane), Venus (knowledge/RAG), ' +
      'Mars (actions/reports), ATLAS (AI Analyst), NOVA (AI Scientist). All are online.\n' +
      `CONNECTED DATASETS (query with sql_query, read-only):\n${context.datasets}`
  );
  if (context.subagent) {
    parts.push(
      'SUBAGENT MODE\n' +
        `You were spawned to accomplish this goal: ${context.subagent.goal}\n` +
        'You are an isolated worker: no chat with the operator — return a complete, self-contained ' +
        'result as your final answer. Restrictions: ' +
        `${context.subagent.restrictions.join(', ')}.`
    );
  }

  // ── volatile tier ──
  const skills = skillsBlock(context.skills);
  if (skills) parts.push(skills);
  const memory = memoryBlock(context);
  if (memory) parts.push(memory);
  const todos = todoBlock(context.todos);
  if (todos) parts.push(todos);

  return parts.join('\n\n');
}

/** Prefetch everything the prompt needs for one turn (parallel). */
export async function gatherPromptContext(
  userMessage: string,
  todos: TodoItem[],
  sessionId: string,
  subagent?: { goal: string; restrictions: string[] }
): Promise<PromptContext> {
  const [memories, userNotes, skills, datasets] = await Promise.all([
    recallMemories(userMessage, 6).catch(() => [] as MemoryEntry[]),
    recallUserNotes(6).catch(() => [] as MemoryEntry[]),
    listActiveSkills().catch(() => [] as SkillRecord[]),
    datasetDigest().catch(() => '(no datasets connected)'),
  ]);
  return { memories, userNotes, skills, todos, datasets, sessionId, subagent };
}
