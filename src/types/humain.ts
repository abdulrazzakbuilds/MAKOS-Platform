/**
 * HUMAIN — the master agent of MAKOS.
 * Type contract shared by the engine (src/lib/humain), the API routes
 * (src/app/api/humain) and the frontend console.
 *
 * The agent is a faithful re-implementation of the open-source agent
 * architecture that inspires it (turn loop, curated memory, skills,
 * delegation), rebuilt natively in TypeScript on the Z.ai GLM model.
 */

import type { Artifact } from '@/types/makos';
export type { Artifact };

/* --------------------------------- protocol -------------------------------- */

/** One parsed tool call inside an assistant turn. */
export interface ToolCallRequest {
  callId: string;
  name: string;
  args: Record<string, unknown>;
}

/** Result of executing one tool call. */
export interface ToolCallOutcome {
  callId: string;
  name: string;
  ok: boolean;
  result: string; // textual observation fed back to the model (capped)
  durationMs: number;
  artifacts?: Artifact[]; // rendered in the console
  todos?: TodoItem[]; // when the tool mutates the plan
}

/** Hermes-style todo item. status: pending | in_progress | completed | cancelled */
export interface TodoItem {
  id: string;
  content: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
}

/** Memory operation (atomic batch entries). target: memory | user */
export interface MemoryOperation {
  action: 'add' | 'replace' | 'remove';
  target: 'memory' | 'user';
  content?: string; // complete new entry (add / replace)
  old_text?: string; // locator (replace / remove)
}

export interface MemoryEntry {
  id: string;
  target: 'memory' | 'user';
  content: string;
  createdAt: string;
  updatedAt: string;
}

/** Skill (procedural memory) — the SKILL package record. */
export interface SkillRecord {
  slug: string;
  name: string;
  description: string;
  steps: string[];
  tools: string[];
  origin: 'self' | 'operator' | 'builtin';
  viewCount: number;
  usageCount: number;
  status: 'active' | 'stale' | 'archived';
  version: number;
  lastActivity: string;
}

/** Persisted timeline event for one assistant message (replayable). */
export type HumainEvent =
  | { kind: 'tool_call'; callId: string; name: string; args: Record<string, unknown> }
  | {
      kind: 'tool_result';
      callId: string;
      name: string;
      ok: boolean;
      result: string;
      durationMs: number;
    }
  | { kind: 'todo'; todos: TodoItem[] }
  | { kind: 'memory'; action: string; target: string; content?: string }
  | { kind: 'delegation'; goal: string; status: string; result?: string }
  | { kind: 'skill'; action: string; name: string };

/* ------------------------------- stream events ------------------------------ */

/** SSE events emitted by POST /api/humain/chat (one JSON object per `data:`). */
export type HumainStreamEvent =
  | { type: 'session'; sessionId: string; title: string }
  | { type: 'memory_recall'; memories: string[] }
  | { type: 'iteration_start'; iteration: number; max: number }
  | { type: 'delta'; text: string } // live working text (tool blocks stripped)
  | { type: 'tool_call'; callId: string; name: string; args: Record<string, unknown> }
  | {
      type: 'tool_result';
      callId: string;
      name: string;
      ok: boolean;
      result: string;
      durationMs: number;
    }
  | { type: 'artifact'; artifact: Artifact }
  | { type: 'todo'; todos: TodoItem[] }
  | { type: 'memory_op'; action: string; target: string; content?: string }
  | { type: 'delegation'; goal: string; status: string; result?: string }
  | { type: 'skill'; action: string; name: string }
  | { type: 'final_start' }
  | { type: 'final_delta'; text: string }
  | {
      type: 'done';
      messageId: string;
      llmCalls: number;
      toolCalls: number;
      durationMs: number;
    }
  | { type: 'error'; message: string };

/* --------------------------------- sessions -------------------------------- */

export interface HumainSessionSummary {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: string;
}

export interface HumainMessageView {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  events: HumainEvent[];
  artifacts: Artifact[];
  llmCalls: number;
  toolCalls: number;
  durationMs: number;
  createdAt: string;
}

export interface HumainSessionDetail {
  id: string;
  title: string;
  createdAt: string;
  messages: HumainMessageView[];
}

/* ---------------------------------- tools ---------------------------------- */

export interface HumainToolInfo {
  name: string;
  category: string;
  description: string;
  emoji?: string;
}

export interface HumainOverview {
  tools: HumainToolInfo[];
  memories: number;
  userNotes: number;
  skills: number;
  sessions: number;
}
