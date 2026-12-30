/**
 * HUMAIN — tool registry.
 *
 * Ports the registry pattern of the source agent design: every tool is an
 * entry with an id, a JSON-schema-ish argument description, a category, and
 * a handler returning { summary, artifacts? }. The registry is the single
 * dispatch surface for the turn loop; errors are normalized into
 * [TOOL_ERROR] strings capped at 2048 chars, exactly like the source.
 */
import type { Artifact, ToolCallRequest } from '@/types/humain' ;
import type { ToolArgs, ToolOutput } from '@/lib/makos/agents/tools';

export interface HumainToolDef {
  name: string;
  category: 'research' | 'data' | 'viz' | 'mining' | 'knowledge' | 'action' | 'memory' | 'skills' | 'planning' | 'delegate' | 'workspace' | 'media';
  emoji: string;
  description: string; // one line for the catalog
  schema: string; // compact args description for the model
  /** Tools the subagent lane may never call. */
  mainOnly?: boolean;
  run: (args: ToolArgs) => Promise<ToolOutput>;
}

export const HUMAIN_TOOLS: Record<string, HumainToolDef> = {};

export function registerTool(def: HumainToolDef): void {
  HUMAIN_TOOLS[def.name] = def;
}

export function humainToolCount(): number {
  return Object.keys(HUMAIN_TOOLS).length;
}

/* ------------------------------- catalog text -------------------------------- */

/** Render the tool catalog for the system prompt (compact, grouped). */
export function renderToolCatalog(): string {
  const names = Object.keys(HUMAIN_TOOLS);
  if (names.length === 0) return '(none)';
  return names
    .map((name) => {
      const t = HUMAIN_TOOLS[name];
      return `- ${name} — ${t.description} | args: ${t.schema}`;
    })
    .join('\n');
}

/* --------------------------------- dispatch ---------------------------------- */

const TOOL_ERROR_CAP = 2048;

function capError(message: string): string {
  const clean = message
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > TOOL_ERROR_CAP ? `${clean.slice(0, TOOL_ERROR_CAP)}…` : clean;
}

export interface DispatchOutcome {
  ok: boolean;
  summary: string;
  artifacts?: Artifact[];
}

/** Dispatch one parsed tool call with full error normalization. */
export async function dispatchTool(call: ToolCallRequest): Promise<DispatchOutcome> {
  const tool = HUMAIN_TOOLS[call.name];
  if (!tool) {
    const known = Object.keys(HUMAIN_TOOLS).slice(0, 40).join(', ');
    return {
      ok: false,
      summary: `[TOOL_ERROR] unknown tool "${call.name}". Known tools: ${known}`,
    };
  }
  try {
    const args =
      call.args && typeof call.args === 'object' && !Array.isArray(call.args)
        ? (call.args as ToolArgs)
        : {};
    const out = await tool.run(args);
    return { ok: true, summary: out.summary, artifacts: out.artifacts };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, summary: `[TOOL_ERROR] ${capError(message)}` };
  }
}

/* ------------------------------ call parsing --------------------------------- */

/**
 * Tool-block scavenger. The model occasionally drifts from the canonical
 * <<<TOOL\n{json}\nTOOL>>> shape, e.g.:
 *   <<<dataset_digest TOOL>>>              (bare name, no args)
 *   <<<dataset_digest\n{"sql":...}\nTOOL>>> (name-first instead of TOOL-first)
 *   <<<TOOL {"name":...} TOOL>>>            (inline JSON)
 * Every variant is normalized into a ToolCallRequest here so a tool call is
 * NEVER mistaken for a final answer (the #1 agent-breakage mode).
 */
const TOOL_BLOCK_ANY_RE = /<<<\s*([\s\S]*?)>>>/g;
const TOOL_NAME_HINT_RE = /^[\s"']*([a-z][a-z0-9_]*)[\s"']*?(?=\{|$)/i;

/** True when a token looks like a registered tool id (loose containment too). */
function looksLikeToolName(token: string): boolean {
  const t = token.trim().toLowerCase();
  if (!t) return false;
  if (HUMAIN_TOOLS[t]) return true;
  // The model may write "TOOL" or "tool_call" markers — not tool names.
  if (t === 'tool' || t === 'tool_call') return false;
  return Object.keys(HUMAIN_TOOLS).some((k) => k === t);
}

interface ScavengedCall {
  name: string;
  args: Record<string, unknown>;
}

/** Extract a call from the inner body of one <<<...>>> block. */
function scavengeBlockBody(inner: string): ScavengedCall | null {
  let body = inner.trim();

  // Strip a trailing closing marker like "TOOL" (from "... TOOL>>>" shapes).
  body = body.replace(/[\s"']*TOOL[\s"']*$/i, '').trim();

  // 1) Canonical JSON payload with "name".
  const parsed = tolerantParse(body);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as { name?: unknown; args?: unknown; arguments?: unknown; parameters?: unknown };
    if (typeof obj.name === 'string' && obj.name.length > 0) {
      let args: Record<string, unknown>;
      const nested = obj.args ?? obj.arguments ?? obj.parameters;
      if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        args = nested as Record<string, unknown>;
      } else {
        const flat = { ...(parsed as Record<string, unknown>) };
        delete flat.name;
        delete flat.args;
        delete flat.arguments;
        delete flat.parameters;
        args = flat;
      }
      return { name: obj.name.trim(), args };
    }
  }

  // 2) Name-first variant: "<name>\n{json}" or "<name> {json}".
  const jsonStart = body.indexOf('{');
  if (jsonStart > 0) {
    const head = body.slice(0, jsonStart).trim().replace(/^["']+|["']+$/g, '');
    const tail = body.slice(jsonStart).trim();
    if (looksLikeToolName(head)) {
      const tailParsed = tolerantParse(tail);
      if (tailParsed && typeof tailParsed === 'object' && !Array.isArray(tailParsed)) {
        const tobj = tailParsed as { name?: unknown; args?: unknown; arguments?: unknown; parameters?: unknown };
        if (typeof tobj.name === 'string' && looksLikeToolName(tobj.name)) {
          // Payload itself carries the name — trust the payload.
          const nested = tobj.args ?? tobj.arguments ?? tobj.parameters;
          const args =
            nested && typeof nested === 'object' && !Array.isArray(nested)
              ? (nested as Record<string, unknown>)
              : (() => {
                  const flat = { ...(tailParsed as Record<string, unknown>) };
                  delete flat.name;
                  delete flat.args;
                  delete flat.arguments;
                  delete flat.parameters;
                  return flat;
                })();
          return { name: tobj.name.trim(), args };
        }
        // Payload is args-only for the named tool.
        return { name: head, args: tailParsed as Record<string, unknown> };
      }
      // Unparseable JSON after a plausible tool name → call with raw string arg.
      return { name: head, args: tail.length > 0 ? { input: tail.slice(0, 500) } : {} };
    }
  }

  // 3) Bare tool name, no args ("<<<dataset_digest TOOL>>>").
  const bare = body.replace(/["'\s]+/g, ' ').trim();
  if (looksLikeToolName(bare)) {
    return { name: bare.toLowerCase(), args: {} };
  }
  const hint = TOOL_NAME_HINT_RE.exec(body);
  if (hint && looksLikeToolName(hint[1])) {
    return { name: hint[1].toLowerCase(), args: {} };
  }
  return null;
}

/** Parse every tool block from a model reply (tolerant, all variants). */
export function parseToolCalls(raw: string): ToolCallRequest[] {
  const calls: ToolCallRequest[] = [];
  let match: RegExpExecArray | null;
  TOOL_BLOCK_ANY_RE.lastIndex = 0;
  while ((match = TOOL_BLOCK_ANY_RE.exec(raw)) !== null) {
    const found = scavengeBlockBody(match[1]);
    if (found) {
      calls.push({
        callId: `call_${calls.length}_${Date.now().toString(36)}`,
        name: found.name,
        args: found.args,
      });
    }
    // Unparseable blocks are silently dropped — the model sees the round continue.
  }
  // Also accept fenced ```tool ... ``` variants the model may fall back to.
  if (calls.length === 0) {
    const fenceRe = /```(?:tool|tool_call)\s*\n([\s\S]*?)```/g;
    let fence: RegExpExecArray | null;
    while ((fence = fenceRe.exec(raw)) !== null) {
      const parsed = tolerantParse(fence[1].trim());
      if (parsed && typeof parsed === 'object' && typeof (parsed as { name?: unknown }).name === 'string') {
        const obj = parsed as { name: string; args?: unknown };
        calls.push({
          callId: `call_${calls.length}_${Date.now().toString(36)}`,
          name: obj.name.trim(),
          args: (obj.args && typeof obj.args === 'object' ? obj.args : {}) as Record<string, unknown>,
        });
      }
    }
  }
  return dedupeCalls(calls);
}

/** Canonicalized-args dedup (first wins) — the source's round hygiene. */
function dedupeCalls(calls: ToolCallRequest[]): ToolCallRequest[] {
  const seen = new Set<string>();
  const out: ToolCallRequest[] = [];
  for (const call of calls) {
    const key = `${call.name}::${stableStringify(call.args)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(call);
  }
  return out;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function tolerantParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    /* fall through */
  }
  const first = text.indexOf('{');
  if (first === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = first; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(first, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Strip tool blocks from a reply (for clean final text / working notes). */
export function stripToolBlocks(raw: string): string {
  return raw
    // Any complete <<<...>>> block, whatever its dialect.
    .replace(/<<<[\s\S]*?>>>/g, '')
    // Stray unclosed openers (model truncated mid-block).
    .replace(/<<<[\s\S]*$/g, '')
    // Orphan closing markers.
    .replace(/(?:^|\n)[ \t]*>>>[ \t]*(?=\n|$)/g, '\n')
    .replace(/```(?:tool|tool_call)\s*\n[\s\S]*?```/g, '')
    // Lone protocol words left after stripping.
    .replace(/(?:^|\n)[ \t]*(?:TOOL>>>|<<<TOOL|<<<)[ \t]*(?=\n|$)/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
