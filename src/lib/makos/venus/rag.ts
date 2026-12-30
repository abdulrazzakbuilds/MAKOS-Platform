/**
 * MAKOS Venus (knowledge plane) - retrieval-augmented answering.
 */
import type { KnowledgeSearchResult } from '@/types/makos';
import { chatComplete, chatStream } from '../core/llm';
import { search } from './retrieval';

export interface RagAnswer {
  answer: string;
  sources: KnowledgeSearchResult[];
}

const SYSTEM_PROMPT =
  'You are the Venus knowledge plane of the MAKOS platform. Answer strictly from the provided ' +
  'context blocks. Cite the blocks you used with bracketed numbers like [1] or [2][3] at the end of the ' +
  'relevant sentences. If the context does not contain the answer, say so plainly and suggest what to add ' +
  'to the knowledge base. Be concise, structured and precise.';

function contextBlock(results: KnowledgeSearchResult[]): string {
  return results
    .map((r, i) => `[${i + 1}] ${r.docTitle}\n${r.text}`)
    .join('\n\n---\n\n');
}

/**
 * Answer a question from the indexed knowledge base.
 * When `onDelta` is provided the answer streams; otherwise a single completion
 * is returned. Citations map to the returned sources array (1-based).
 */
export async function answerWithKnowledge(
  question: string,
  onDelta?: (text: string) => void
): Promise<RagAnswer> {
  const results = await search(question, 5);
  const context = results.length > 0 ? contextBlock(results) : '(the knowledge base is empty)';

  const messages = [
    { role: 'system' as const, content: SYSTEM_PROMPT },
    {
      role: 'user' as const,
      content: `Context blocks:\n${context}\n\nQuestion: ${question}`,
    },
  ];

  let answer: string;
  if (onDelta) {
    answer = await chatStream(messages, onDelta);
    if (!answer) {
      // Stream failed - fall back to a single completion so users still get text.
      answer = await chatComplete(messages);
      if (answer) onDelta(answer);
    }
  } else {
    answer = await chatComplete(messages);
  }

  if (!answer) {
    answer =
      results.length > 0
        ? 'The knowledge plane could not reach the model just now, but relevant documents were found - try searching the knowledge base directly.'
        : 'No indexed knowledge matches this question yet. Add documents to the Venus knowledge plane first.';
  }

  return { answer, sources: results };
}
