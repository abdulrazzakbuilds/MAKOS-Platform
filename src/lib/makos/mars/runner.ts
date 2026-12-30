/**
 * MAKOS Mars (action plane) — task runner.
 * Executes fetch / summarize / report / insight actions and persists TaskRuns.
 */
import { db } from '@/lib/db';
import type { Artifact, TaskRun } from '@/types/makos';
import { chatComplete, chatJSON, getZAI } from '../core/llm';
import { search } from '../venus/retrieval';

export type MarsTaskType = 'fetch' | 'summarize' | 'report' | 'insight';

export interface MarsPayload {
  url?: string;
  text?: string;
  topic?: string;
  context?: string;
}

interface TaskRunRow {
  id: string;
  type: string;
  title: string;
  status: string;
  input: string;
  output: string | null;
  artifactsJson: string;
  durationMs: number | null;
  createdAt: Date;
}

function toTaskRun(row: TaskRunRow): TaskRun {
  return {
    id: row.id,
    type: row.type as TaskRun['type'],
    title: row.title,
    status: row.status as TaskRun['status'],
    input: row.input,
    output: row.output ?? undefined,
    artifacts: (JSON.parse(row.artifactsJson || '[]') as Artifact[]) ?? undefined,
    durationMs: row.durationMs ?? undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listTasks(limit = 30): Promise<TaskRun[]> {
  const rows = await db.taskRun.findMany({ orderBy: { createdAt: 'desc' }, take: limit });
  return rows.map(toTaskRun);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function runFetch(payload: MarsPayload): Promise<{ output: string; artifact?: Artifact }> {
  const url = payload.url?.trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('Fetch tasks need a valid http(s) URL.');
  }
  const zai = await getZAI();
  const result = await zai.functions.invoke('page_reader', { url });
  const data = result?.data;
  const title = data?.title?.trim() || url;
  const text = htmlToText(data?.html ?? '');
  if (!text) throw new Error('The page reader returned no readable content.');
  const truncated = text.length > 4000 ? `${text.slice(0, 4000)}\n\n[... truncated at 4000 chars]` : text;
  const output = `Fetched: ${title}\nSource: ${url}\n\n${truncated}`;
  return {
    output,
    artifact: {
      type: 'code',
      title: `Page text — ${title}`,
      language: 'text',
      code: truncated,
    },
  };
}

async function runSummarize(payload: MarsPayload): Promise<{ output: string }> {
  const text = (payload.text ?? '').trim();
  if (!text) throw new Error('Summarize tasks need text input.');
  const capped = text.slice(0, 3000);
  const summary = await chatComplete(
    [
      {
        role: 'system',
        content:
          'You are the Mars action plane of MAKOS. Summarize the provided text into a tight brief: ' +
          '3-6 bullet points plus a one-line takeaway. Plain text, no markdown headers.',
      },
      { role: 'user', content: capped },
    ],
    { fallback: 'The summarizer was briefly unreachable — try the task again.' }
  );
  return { output: summary };
}

interface ReportShape {
  title?: string;
  sections?: { heading?: string; body?: string }[];
}

async function runReport(payload: MarsPayload): Promise<{ output: string; artifact: Artifact }> {
  const topic = payload.topic?.trim() || 'Untitled analysis';
  const context = (payload.context ?? '').trim().slice(0, 4000);
  const parsed = await chatJSON<ReportShape>([
    {
      role: 'system',
      content:
        'You are the Mars action plane of MAKOS, generating business documents. Produce a structured report. ' +
        'Return JSON: {"title": string, "sections": [{"heading": string, "body": string}]} with 4-6 sections. ' +
        'Bodies are 2-5 sentences of substantive analysis each.',
    },
    {
      role: 'user',
      content: `Topic: ${topic}${context ? `\n\nSupporting context:\n${context}` : ''}`,
    },
  ]);

  const sections = (parsed?.sections ?? [])
    .filter((s) => s && s.heading && s.body)
    .map((s) => ({ heading: String(s.heading), body: String(s.body) }));

  if (sections.length === 0) {
    throw new Error('The report generator returned no usable sections.');
  }

  const title = parsed?.title?.trim() || topic;
  const artifact: Artifact = { type: 'report', title, sections };
  const output = [`# ${title}`, ''].concat(
    sections.flatMap((s) => [`## ${s.heading}`, '', s.body, ''])
  ).join('\n');
  return { output, artifact };
}

async function runInsight(payload: MarsPayload): Promise<{ output: string }> {
  const topic = payload.topic?.trim() || payload.text?.trim().slice(0, 300) || 'general operations';
  const hits = await search(topic, 4);
  const context = hits.length
    ? hits.map((h, i) => `[${i + 1}] ${h.docTitle}: ${h.text.slice(0, 400)}`).join('\n\n')
    : '(no indexed knowledge found)';
  const brief = await chatComplete(
    [
      {
        role: 'system',
        content:
          'You are the Mars action plane of MAKOS producing an insight brief. Combine the knowledge-base ' +
          'context with sharp business reasoning. 4-6 bullets + one recommendation line.',
      },
      { role: 'user', content: `Topic: ${topic}\n\nKnowledge context:\n${context}` },
    ],
    { fallback: 'The insight engine was briefly unreachable — try again.' }
  );
  return { output: brief };
}

/** Execute a Mars task end-to-end (persisted with status transitions). */
export async function runTask(
  type: MarsTaskType,
  payload: MarsPayload,
  title?: string
): Promise<TaskRun> {
  const input = JSON.stringify(payload).slice(0, 4000);
  const runTitle =
    title?.trim() ||
    ({
      fetch: `Fetch — ${payload.url ?? 'page'}`,
      summarize: 'Summarize text',
      report: `Report — ${payload.topic ?? 'analysis'}`,
      insight: `Insight — ${payload.topic ?? 'operations'}`,
    }[type] ?? 'Mars task');

  const row = await db.taskRun.create({
    data: { type, title: runTitle, status: 'queued', input },
  });

  const started = Date.now();
  await db.taskRun.update({ where: { id: row.id }, data: { status: 'running' } });

  try {
    let result: { output: string; artifact?: Artifact };
    switch (type) {
      case 'fetch':
        result = await runFetch(payload);
        break;
      case 'summarize':
        result = await runSummarize(payload);
        break;
      case 'report':
        result = await runReport(payload);
        break;
      case 'insight':
        result = await runInsight(payload);
        break;
      default:
        throw new Error(`Unknown task type: ${type}`);
    }

    const durationMs = Date.now() - started;
    const done = await db.taskRun.update({
      where: { id: row.id },
      data: {
        status: 'done',
        output: result.output.slice(0, 8000),
        artifactsJson: result.artifact ? JSON.stringify([result.artifact]) : '[]',
        durationMs,
      },
    });
    return toTaskRun(done as unknown as TaskRunRow);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - started;
    const failed = await db.taskRun.update({
      where: { id: row.id },
      data: {
        status: 'error',
        output: `Task failed: ${message}`,
        durationMs,
      },
    });
    return toTaskRun(failed as unknown as TaskRunRow);
  }
}
