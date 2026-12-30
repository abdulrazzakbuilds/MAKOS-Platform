// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mars/engine.ts — MarsEngine facade (Action Plane heart).
// the action-plane's capability surface, reconstructed per the DNA map:
//   file operations (jailed) · organize · sandbox execution · browser
//   navigation/click · document/website/spreadsheet generation ·
//   VLM perception + action planning. Every action is ledgered (ActionRecord).
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { kernelBus } from '../core/events';
import { planeRegistry } from '../core/registry';
import type { MarsAction } from '../core/types';
import {
  fileOperation,
  listFiles,
  organizeFolder,
  type FileOp,
  type FileOperationResult,
  type OrganizeResult,
} from './filesystem';
import { executeSandboxed } from './sandbox';
import { clickLink, navigate, readContent } from './browser';
import {
  generateDocument,
  generateSpreadsheet,
  type GeneratedDocument,
} from './docgen';
import { perceiveImage, planNextAction } from './perception';
import type { BrowserState, PerceptionResult, SandboxResult } from '../core/types';

async function ledger(args: {
  workspaceId?: string;
  threadId?: string;
  actionType: MarsAction;
  status: 'ok' | 'error' | 'denied';
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  durationMs: number;
}): Promise<void> {
  try {
    await db.actionRecord.create({
      data: {
        workspaceId: args.workspaceId,
        threadId: args.threadId,
        actionType: args.actionType,
        status: args.status,
        inputJson: JSON.stringify(args.input).slice(0, 8000),
        outputJson: JSON.stringify(args.output).slice(0, 16000),
        durationMs: args.durationMs,
      },
    });
  } catch {
    /* ledger must never break the action */
  }
}

export class MarsEngine {
  /** Jailed filesystem operations. */
  async file(args: {
    op: FileOp;
    path: string;
    content?: string;
    destination?: string;
    workspaceId?: string;
    threadId?: string;
  }): Promise<FileOperationResult> {
    const t0 = Date.now();
    const result = await planeRegistry.invokePlane('mars', `mars.file.${args.op}`, () =>
      fileOperation(args.op, args.path, args.content, args.destination)
    );
    await ledger({
      workspaceId: args.workspaceId,
      threadId: args.threadId,
      actionType: 'file',
      status: result.ok ? 'ok' : 'error',
      input: { op: args.op, path: args.path, destination: args.destination },
      output: result as unknown as Record<string, unknown>,
      durationMs: Date.now() - t0,
    });
    return result;
  }

  async list(path = '/'): Promise<FileOperationResult> {
    const entries = await planeRegistry.invokePlane('mars', 'mars.file.list', () => listFiles(path));
    return { op: 'list', path, ok: true, entries };
  }

  /** Intelligent file organization (the action-plane organizer). */
  async organize(args: {
    path?: string;
    workspaceId?: string;
  }): Promise<OrganizeResult> {
    const t0 = Date.now();
    const result = await planeRegistry.invokePlane('mars', 'mars.organize', () =>
      organizeFolder(args.path ?? '/')
    );
    await ledger({
      workspaceId: args.workspaceId,
      actionType: 'organize',
      status: 'ok',
      input: { path: args.path ?? '/' },
      output: { moved: result.moved.length, folders: result.createdFolders },
      durationMs: Date.now() - t0,
    });
    kernelBus.emit('audit', { action: 'mars.organize', moved: result.moved.length }, { plane: 'mars' });
    return result;
  }

  /** Sandboxed JavaScript execution. */
  async sandbox(args: {
    code: string;
    workspaceId?: string;
    threadId?: string;
  }): Promise<SandboxResult> {
    const t0 = Date.now();
    const result = await planeRegistry.invokePlane('mars', 'mars.sandbox', () =>
      executeSandboxed(args.code)
    );
    await ledger({
      workspaceId: args.workspaceId,
      threadId: args.threadId,
      actionType: 'sandbox',
      status: result.error ? 'error' : 'ok',
      input: { code: args.code.slice(0, 4000) },
      output: { result: result.result, logs: result.logs.slice(0, 20), timedOut: result.timedOut },
      durationMs: Date.now() - t0,
    });
    return result;
  }

  /** Browser automation: navigate to a URL, capture structured state. */
  async browserNavigate(args: {
    url: string;
    workspaceId?: string;
    threadId?: string;
  }): Promise<BrowserState> {
    const t0 = Date.now();
    const state = await planeRegistry.invokePlane('mars', 'mars.browser.navigate', () =>
      navigate(args.url)
    );
    await ledger({
      workspaceId: args.workspaceId,
      threadId: args.threadId,
      actionType: 'browser',
      status: 'ok',
      input: { url: args.url },
      output: { title: state.title, chars: state.contentChars, links: state.links.length },
      durationMs: Date.now() - t0,
    });
    return state;
  }

  /** Browser automation: follow a link from current state. */
  async browserClick(args: {
    state: BrowserState;
    selector: string;
    workspaceId?: string;
  }): Promise<BrowserState> {
    const t0 = Date.now();
    const next = await planeRegistry.invokePlane('mars', 'mars.browser.click', () =>
      clickLink(args.state, args.selector)
    );
    await ledger({
      workspaceId: args.workspaceId,
      actionType: 'browser',
      status: 'ok',
      input: { selector: args.selector },
      output: { url: next.url, title: next.title },
      durationMs: Date.now() - t0,
    });
    return next;
  }

  /** Read page content as clean text (for Venus ingestion — mesh edge). */
  async browserRead(url: string): Promise<{ url: string; title: string; text: string; publishedTime?: string }> {
    return planeRegistry.invokePlane('mars', 'mars.browser.read', () => readContent(url));
  }

  /** Document / website / spreadsheet generation. */
  async generate(args: {
    brief: string;
    kind: 'report' | 'document' | 'website';
    format?: 'md' | 'html';
    title?: string;
    threadId?: string;
    workspaceId?: string;
  }): Promise<GeneratedDocument> {
    const t0 = Date.now();
    const doc = await planeRegistry.invokePlane('mars', `mars.docgen.${args.kind}`, () =>
      generateDocument(args)
    );
    await ledger({
      workspaceId: args.workspaceId,
      threadId: args.threadId,
      actionType: 'docgen',
      status: 'ok',
      input: { kind: args.kind, brief: args.brief.slice(0, 500) },
      output: { path: doc.path, bytes: doc.sizeBytes, title: doc.title },
      durationMs: Date.now() - t0,
    });
    return doc;
  }

  async spreadsheet(args: {
    title: string;
    columns: string[];
    rows: Array<Array<string | number | null>>;
  }): Promise<GeneratedDocument> {
    return planeRegistry.invokePlane('mars', 'mars.docgen.spreadsheet', () =>
      generateSpreadsheet(args)
    );
  }

  /** VLM perception of an interface image. */
  async perceive(args: {
    base64: string;
    mimeType?: string;
    question?: string;
    threadId?: string;
    workspaceId?: string;
  }): Promise<PerceptionResult> {
    const t0 = Date.now();
    const result = await planeRegistry.invokePlane('mars', 'mars.perceive', () =>
      perceiveImage(args)
    );
    await ledger({
      workspaceId: args.workspaceId,
      threadId: args.threadId,
      actionType: 'perception',
      status: 'ok',
      input: { question: args.question, bytes: args.base64.length },
      output: { description: result.description, elements: result.elements.length },
      durationMs: Date.now() - t0,
    });
    return result;
  }

  /** Decide the next action toward a goal given perceived state. */
  async planAction(args: {
    goal: string;
    perception: PerceptionResult;
    threadId?: string;
  }): Promise<{ action: string; reasoning: string }> {
    return planeRegistry.invokePlane('mars', 'mars.plan', () => planNextAction(args));
  }
}

const globalForMars = globalThis as unknown as { __makosMars?: MarsEngine };
export const marsEngine: MarsEngine = globalForMars.__makosMars ?? new MarsEngine();
globalForMars.__makosMars = marsEngine;
