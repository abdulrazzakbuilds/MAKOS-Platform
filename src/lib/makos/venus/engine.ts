// ═══════════════════════════════════════════════════════════════════════════
// MAKOS venus/engine.ts — VenusEngine facade (Knowledge Plane heart).
// The clean interface the whole organism uses to talk to Venus:
//   ingest / query / chat / summarize — the knowledge-plane's capability surface.
// Every method flows through the plane registry (retries + circuit breaker).
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { llmProxy } from '../core/llm-proxy';
import { planeRegistry } from '../core/registry';
import type { Citation, RetrievalResult } from '../core/types';
import {
  ingestFile,
  rechunkDocument,
  type IngestFileArgs,
  type RechunkResult,
} from './ingestion';
import type { IngestResult } from '../core/types';
import {
  assembleContextWindow,
  hitsToCitations,
  retrieve,
  SANE_DEFAULT_SYSTEM_PROMPT,
  type HistoryMessage,
} from './retrieval';

export interface VenusQueryResult extends RetrievalResult {
  citations: Citation[];
}

export interface VenusChatResult {
  answer: string;
  citations: Citation[];
  refused: boolean;
  contextChars: number;
}

export class VenusEngine {
  /** Ingest documents (upload / url / text / cross-plane mesh sources). */
  async ingest(args: IngestFileArgs): Promise<IngestResult> {
    return planeRegistry.invokePlane('venus', 'venus.ingest', () => ingestFile(args));
  }

  /**
   * Re-chunk a document with the workspace's CURRENT RAG settings
   * (the knowledge-plane re-embed on settings change).
   */
  async rechunk(workspaceId: string, documentId: string): Promise<RechunkResult> {
    return planeRegistry.invokePlane('venus', 'venus.rechunk', () =>
      rechunkDocument(workspaceId, documentId)
    );
  }

  /** Pure retrieval — hybrid search + backfill + assembled context. */
  async query(args: {
    workspaceSlug: string;
    workspaceId: string;
    query: string;
    topN?: number;
    history?: HistoryMessage[];
    threadId?: string;
  }): Promise<VenusQueryResult> {
    const result = await planeRegistry.invokePlane('venus', 'venus.query', () =>
      retrieve(args)
    );
    return { ...result, citations: hitsToCitations(result.hits) };
  }

  /**
   * Conversational RAG (the knowledge-plane stream.js port): query mode refuses when
   * no context exists — no hallucination. Chat mode answers with context.
   */
  async chat(args: {
    workspaceSlug: string;
    workspaceId: string;
    message: string;
    history?: HistoryMessage[];
    chatMode?: 'chat' | 'query';
    systemPromptOverride?: string;
    threadId?: string;
  }): Promise<VenusChatResult> {
    const retrieval = await planeRegistry.invokePlane('venus', 'venus.chat.retrieve', () =>
      retrieve({
        workspaceSlug: args.workspaceSlug,
        workspaceId: args.workspaceId,
        query: args.message,
        history: args.history,
        threadId: args.threadId,
      })
    );

    const context = assembleContextWindow(
      // In query mode only fresh hits are used; in chat mode the backfilled
      // window is already merged into hits' context via fillSourceWindow.
      retrieval.hits
    );

    if (args.chatMode === 'query' && retrieval.hits.length === 0) {
      // the knowledge-plane queryRefusalResponse behaviour — refuse, never hallucinate
      return {
        answer:
          'There is no relevant information in this workspace to answer your query.',
        citations: [],
        refused: true,
        contextChars: 0,
      };
    }

    const datetime = new Date().toISOString();
    const systemPrompt = (
      args.systemPromptOverride?.trim() ||
      SANE_DEFAULT_SYSTEM_PROMPT
    ).replace('{datetime}', datetime);

    const messages = [
      { role: 'system' as const, content: systemPrompt },
      ...(args.history ?? []).slice(-10).map((h) => ({
        role: h.role,
        content: h.content,
      })),
      {
        role: 'user' as const,
        content: context
          ? `Context:\n${context}\n\n---\nQuestion: ${args.message}`
          : args.message,
      },
    ];

    const response = await planeRegistry.invokePlane('venus', 'venus.chat.llm', () =>
      llmProxy.complete({ messages, plane: 'venus', threadId: args.threadId })
    );

    return {
      answer: response.content,
      citations: hitsToCitations(retrieval.hits),
      refused: false,
      contextChars: context.length,
    };
  }

  /** Summarize a set of documents (the data-plane SummaryModule merged into Venus). */
  async summarize(args: {
    workspaceId: string;
    documentIds: string[];
  }): Promise<{ summary: string; documentCount: number }> {
    const docs = await db.document.findMany({
      where: { id: { in: args.documentIds }, workspaceId: args.workspaceId },
      include: { chunks: { orderBy: { ordinal: 'asc' }, take: 40 } },
    });
    if (docs.length === 0) throw new Error('No documents found to summarize.');

    const corpus = docs
      .map(
        (d) =>
          `## ${d.title}\n${d.chunks.map((c) => c.content).join('\n').slice(0, 6000)}`
      )
      .join('\n\n');

    const response = await planeRegistry.invokePlane('venus', 'venus.summarize', () =>
      llmProxy.complete({
        plane: 'venus',
        messages: [
          {
            role: 'system',
            content:
              'You are a precise knowledge librarian. Produce a dense, well-structured markdown summary with key findings, entities and actionable insights.',
          },
          { role: 'user', content: `Summarize the following documents:\n\n${corpus}` },
        ],
      })
    );
    return { summary: response.content, documentCount: docs.length };
  }

  /** Workspace isolation check — the multi-tenant boundary (the knowledge-plane DNA). */
  async assertDocumentAccess(workspaceId: string, documentId: string): Promise<void> {
    const doc = await db.document.findUnique({ where: { id: documentId } });
    if (!doc || doc.workspaceId !== workspaceId) {
      throw new Error('Document not found in this workspace (isolation enforced).');
    }
  }
}

const globalForVenus = globalThis as unknown as { __makosVenus?: VenusEngine };
export const venusEngine: VenusEngine = globalForVenus.__makosVenus ?? new VenusEngine();
globalForVenus.__makosVenus = venusEngine;
