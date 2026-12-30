/**
 * MAKOS AI HQ — the employee tool belt (stitched skills).
 *
 * Every tool is REAL: SQL runs through the guarded Mercury engine, knowledge
 * through Venus hybrid retrieval, files through the jailed Mars filesystem,
 * web search + page reading + image generation through the Z.ai gateway,
 * and the shell runs actual commands. Tools are permission-gated per employee.
 */
import { exec } from 'node:child_process';
import { db } from '@/lib/db';
import { getZAI } from '../core/llm';
import { runQuery } from '../mercury/engine';
import { search as knowledgeSearchRaw } from '../venus/retrieval';
import { venusEngine } from '../venus/engine';
import { fileOperation } from '../mars/filesystem';
import { ensureBooted } from '../bootstrap';
import type { HqPermissions, HqStep } from './types';

export interface HqToolContext {
  employeeId: string;
  employeeName: string;
  taskId: string;
  permissions: HqPermissions;
}

export interface HqToolResult {
  ok: boolean;
  summary: string;
  /** Full structured detail kept in the step trace (kept compact). */
  detail?: string;
  artifactId?: string;
}

export interface HqToolDef {
  id: string;
  label: string;
  color: string;
  permission: keyof HqPermissions;
  /** One-line argument contract shown to the model. */
  schema: string;
  run: (args: Record<string, unknown>, ctx: HqToolContext) => Promise<HqToolResult>;
}

/* ------------------------------ helpers ------------------------------ */

function s(v: unknown): string {
  return typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v);
}

function clip(text: string, max = 2400): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}… [+${text.length - max} chars]`;
}

async function createArtifact(
  type: string,
  title: string,
  content: string,
  format = 'text'
): Promise<string> {
  try {
    const boot = await ensureBooted();
    const row = await db.artifact.create({
      data: {
        workspaceId: boot.workspaceId,
        plane: 'hq',
        type,
        title,
        format,
        content,
        sizeBytes: content.length,
        tags: '["ai-hq"]',
      },
    });
    return row.id;
  } catch {
    return '';
  }
}

/** Shell guard — full access, minus unambiguous self-destruction. */
const SHELL_BLOCKLIST = [
  /rm\s+-rf\s+\/(\s|$)/,
  /mkfs(\.|$)/,
  /shutdown|reboot|halt\b/i,
  /:\(\)\s*\{\s*:\|:\s*&\s*\};/, // fork bomb
  />\s*\/dev\/sd[a-z]/,
];

async function runShell(cmd: string, timeoutMs = 20_000): Promise<HqToolResult> {
  const blocked = SHELL_BLOCKLIST.some((re) => re.test(cmd));
  if (blocked) {
    return { ok: false, summary: 'Command blocked by the safety guard.' };
  }
  return new Promise((resolve) => {
    exec(
      cmd,
      { cwd: '/home/z/my-project', timeout: timeoutMs, maxBuffer: 512 * 1024 },
      (err, stdout, stderr) => {
        const out = (stdout || '').toString().trim();
        const errOut = (stderr || '').toString().trim();
        if (err && !out && !errOut) {
          resolve({ ok: false, summary: `Command failed: ${err.message}` });
          return;
        }
        const parts = [
          out ? `stdout: ${clip(out, 1600)}` : '',
          errOut ? `stderr: ${clip(errOut, 600)}` : '',
        ].filter(Boolean);
        resolve({
          ok: !err,
          summary: err ? `Exited with error — ${parts.join(' | ') || err.message}` : clip(parts.join(' | ') || '(no output)', 1600),
        });
      }
    );
  });
}

/* ------------------------------ the tools ------------------------------ */

export const HQ_TOOLS: HqToolDef[] = [
  {
    id: 'web_search',
    label: 'Web Search',
    color: '#5eead4',
    permission: 'web',
    schema: '{"query": string, "num"?: number} — search the live web. Returns ranked results with title, url, snippet.',
    async run(args) {
      const query = s(args.query).trim();
      if (!query) return { ok: false, summary: 'query is required.' };
      try {
        const zai = await getZAI();
        const results = await zai.functions.invoke('web_search', {
          query,
          num: 6,
        });
        if (!Array.isArray(results) || results.length === 0) {
          return { ok: true, summary: 'No results found.' };
        }
        const lines = results.map(
          (r: { name: string; url: string; snippet: string }, i: number) =>
            `${i + 1}. ${r.name} — ${r.url}\n   ${r.snippet}`
        );
        return {
          ok: true,
          summary: `Found ${results.length} results.`,
          detail: clip(lines.join('\n'), 3000),
        };
      } catch (err) {
        return { ok: false, summary: `Web search failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'web_read',
    label: 'Read Web Page',
    color: '#2dd4bf',
    permission: 'web',
    schema: '{"url": string} — fetch a web page and return its readable text content.',
    async run(args) {
      const url = s(args.url).trim();
      if (!/^https?:\/\//.test(url)) return { ok: false, summary: 'A valid http(s) url is required.' };
      try {
        const zai = await getZAI();
        const page = await zai.functions.invoke('page_reader', { url });
        const text = page?.data?.html ?? '';
        const title = page?.data?.title ?? url;
        const plain = text
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!plain) return { ok: false, summary: 'Page returned no readable text.' };
        return {
          ok: true,
          summary: `Read "${title}" (${plain.length} chars).`,
          detail: clip(plain, 3600),
        };
      } catch (err) {
        return { ok: false, summary: `Page read failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'sql_query',
    label: 'SQL Query',
    color: '#f59e0b',
    permission: 'data',
    schema: '{"sql": string} — run a read-only SELECT against the MAKOS SQLite data warehouse. Returns rows as JSON.',
    async run(args) {
      const sql = s(args.sql).trim();
      if (!sql) return { ok: false, summary: 'sql is required.' };
      try {
        const result = await runQuery(sql);
        const preview = result.rows
          .slice(0, 12)
          .map((r) => JSON.stringify(r))
          .join('\n');
        return {
          ok: true,
          summary: `${result.rowCount} row(s) in ${result.durationMs}ms.`,
          detail: `Columns: ${result.columns.join(', ')}\n${clip(preview, 2400)}`,
        };
      } catch (err) {
        return { ok: false, summary: `SQL failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'knowledge_search',
    label: 'Knowledge Search',
    color: '#10b981',
    permission: 'knowledge',
    schema: '{"query": string, "topK"?: number} — hybrid retrieval over the workspace knowledge base.',
    async run(args) {
      const query = s(args.query).trim();
      if (!query) return { ok: false, summary: 'query is required.' };
      try {
        const hits = await knowledgeSearchRaw(query, 6);
        if (hits.length === 0) return { ok: true, summary: 'No knowledge-base hits.', detail: '' };
        const lines = hits.map(
          (h, i) => `${i + 1}. [${h.docTitle}] (score ${h.score.toFixed(3)})\n   ${clip(h.text, 400)}`
        );
        return {
          ok: true,
          summary: `${hits.length} passage(s) retrieved.`,
          detail: clip(lines.join('\n'), 2800),
        };
      } catch (err) {
        return { ok: false, summary: `Knowledge search failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'knowledge_write',
    label: 'Save to Knowledge',
    color: '#34d399',
    permission: 'knowledge',
    schema: '{"title": string, "content": string} — persist a note into the knowledge base for future retrieval.',
    async run(args) {
      const title = s(args.title).trim() || 'Untitled HQ note';
      const content = s(args.content).trim();
      if (!content) return { ok: false, summary: 'content is required.' };
      try {
        const boot = await ensureBooted();
        await venusEngine.ingest({
          workspaceId: boot.workspaceId,
          filename: `${title}.md`,
          content: `# ${title}\n\n${content}`,
          sourceType: 'mars',
        });
        return { ok: true, summary: `Saved "${title}" (${content.length} chars) to the knowledge base.` };
      } catch (err) {
        return { ok: false, summary: `Knowledge write failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'file_write',
    label: 'Write File',
    color: '#f43f5e',
    permission: 'files',
    schema: '{"path": string, "content": string} — write a file into the MAKOS workspace volume.',
    async run(args) {
      const path = s(args.path).trim();
      const content = s(args.content);
      if (!path) return { ok: false, summary: 'path is required.' };
      try {
        const res = await fileOperation('write', path, content);
        if (!res.ok) return { ok: false, summary: `Write failed: ${res.error ?? 'unknown'}` };
        const artifactId = await createArtifact('file', path.split('/').pop() ?? path, content);
        return { ok: true, summary: `Wrote ${content.length} bytes to ${path}.`, artifactId };
      } catch (err) {
        return { ok: false, summary: `Write failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'file_read',
    label: 'Read Files',
    color: '#fb7185',
    permission: 'files',
    schema: '{"path": string} — read one file from the workspace volume, or list a directory.',
    async run(args) {
      const path = s(args.path).trim() || '/';
      try {
        const stat = await fileOperation('stat', path);
        const statType = stat.entries?.[0]?.type;
        if (stat.ok && statType === 'directory') {
          const list = await fileOperation('list', path);
          const names = (list.entries ?? []).map((e) => `${e.name}${e.type === 'directory' ? '/' : ''}`);
          return { ok: true, summary: `${names.length} entr(ies) in ${path}.`, detail: clip(names.join('\n'), 1600) };
        }
        const res = await fileOperation('read', path);
        if (!res.ok) return { ok: false, summary: `Read failed: ${res.error ?? 'unknown'}` };
        return { ok: true, summary: `Read ${res.sizeBytes} bytes from ${path}.`, detail: clip(res.content ?? '', 2800) };
      } catch (err) {
        return { ok: false, summary: `Read failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'shell',
    label: 'Shell Command',
    color: '#ff4d2e',
    permission: 'computer',
    schema: '{"command": string} — execute a shell command on the host (full computer access, 20s timeout).',
    async run(args) {
      const command = s(args.command ?? args.cmd).trim();
      if (!command) return { ok: false, summary: 'command is required.' };
      return runShell(command);
    },
  },
  {
    id: 'chart_create',
    label: 'Create Chart',
    color: '#a78bfa',
    permission: 'data',
    schema: '{"title": string, "chartType": "bar"|"line"|"pie"|"area", "labels": string[], "values": number[]} — build a chart artifact.',
    async run(args) {
      const title = s(args.title).trim() || 'HQ chart';
      const chartType = s(args.chartType) || 'bar';
      const labels = Array.isArray(args.labels) ? args.labels.map((x) => s(x)) : [];
      const values = Array.isArray(args.values) ? args.values.map((v) => (typeof v === 'number' ? v : Number(v) || 0)) : [];
      if (labels.length === 0 || values.length === 0) {
        return { ok: false, summary: 'labels and values arrays are required.' };
      }
      const spec = { type: chartType, labels, values };
      const artifactId = await createArtifact('chart', title, JSON.stringify(spec), 'json');
      return { ok: artifactId ? true : false, summary: `Chart "${title}" (${chartType}, ${labels.length} points) created.`, artifactId };
    },
  },
  {
    id: 'report_write',
    label: 'Write Report',
    color: '#e879f9',
    permission: 'files',
    schema: '{"title": string, "content": string} — publish a markdown report artifact for the operator.',
    async run(args) {
      const title = s(args.title).trim() || 'HQ report';
      const content = s(args.content);
      if (!content) return { ok: false, summary: 'content is required.' };
      const artifactId = await createArtifact('report', title, content, 'markdown');
      return { ok: true, summary: `Report "${title}" published (${content.length} chars).`, artifactId };
    },
  },
  {
    id: 'image_generate',
    label: 'Generate Image',
    color: '#fb923c',
    permission: 'images',
    schema: '{"prompt": string} — generate an image from a text prompt.',
    async run(args) {
      const prompt = s(args.prompt).trim();
      if (!prompt) return { ok: false, summary: 'prompt is required.' };
      try {
        const zai = await getZAI();
        const res = await zai.images.generations.create({ prompt, size: '1024x1024' });
        const b64 = res?.data?.[0]?.base64;
        if (!b64) return { ok: false, summary: 'Image generation returned no data.' };
        const dataUrl = `data:image/png;base64,${b64}`;
        const artifactId = await createArtifact('image', prompt.slice(0, 60), dataUrl, 'image');
        return { ok: true, summary: `Image generated for: "${clip(prompt, 80)}".`, artifactId };
      } catch (err) {
        return { ok: false, summary: `Image generation failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'delegate_task',
    label: 'Delegate Task',
    color: '#38bdf8',
    permission: 'data',
    schema: '{"title": string, "description": string, "assigneeName"?: string, "priority"?: "low"|"medium"|"high"|"urgent"} — create a new HQ task, optionally for a coworker.',
    async run(args) {
      const title = s(args.title).trim();
      const description = s(args.description);
      if (!title) return { ok: false, summary: 'title is required.' };
      let assigneeId: string | null = null;
      const assigneeName = s(args.assigneeName).trim();
      if (assigneeName) {
        const match = await db.hqEmployee.findFirst({
          where: { name: { contains: assigneeName } },
        });
        assigneeId = match?.id ?? null;
      }
      const task = await db.hqTask.create({
        data: {
          title,
          description,
          priority: ['low', 'medium', 'high', 'urgent'].includes(s(args.priority))
            ? s(args.priority)
            : 'medium',
          assigneeId,
          status: assigneeId ? 'queued' : 'backlog',
        },
      });
      await db.hqActivity.create({
        data: {
          kind: 'delegate',
          actor: 'AI HQ',
          color: '#38bdf8',
          message: `Delegated "${title}"${assigneeName ? ` to ${assigneeName}` : ''}.`,
          taskId: task.id,
        },
      });
      return { ok: true, summary: `Task "${title}" created (${assigneeId ? 'assigned' : 'backlog'}).` };
    },
  },

  /* ── v0.9 Tools Arsenal — the UI-TARS browser + computer operators ────── */

  {
    id: 'browser_open',
    label: 'Browser Open',
    color: '#22d3ee',
    permission: 'web',
    schema:
      '{"url": string} — open a web page in the browser operator (DOM strategy) and get its map: title, headings, readable text, and links [L1..Ln].',
    async run(args) {
      const url = s(args.url).trim();
      if (!/^https?:\/\//.test(url)) return { ok: false, summary: 'A valid http(s) url is required.' };
      try {
        const { openUrl, pageBrief } = await import(
          '../mars/operators/browser-operator'
        );
        const map = await openUrl(url);
        return {
          ok: true,
          summary: `Opened "${map.title}" — ${map.chars} chars, ${map.links.length} links.`,
          detail: clip(pageBrief(map), 3200),
        };
      } catch (err) {
        return { ok: false, summary: `Browser open failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'browser_follow',
    label: 'Browser Follow',
    color: '#0ea5e9',
    permission: 'web',
    schema:
      '{"currentUrl": string, "linkText": string} — click a link by its visible text from the current page map (one hop), then read the destination.',
    async run(args) {
      const currentUrl = s(args.currentUrl ?? args.url).trim();
      const linkText = s(args.linkText).trim();
      if (!/^https?:\/\//.test(currentUrl) || !linkText) {
        return { ok: false, summary: 'currentUrl and linkText are required.' };
      }
      try {
        const { openUrl, followLink, pageBrief } = await import(
          '../mars/operators/browser-operator'
        );
        const map = await openUrl(currentUrl);
        const next = await followLink(map, linkText);
        return {
          ok: true,
          summary: `Followed "${linkText}" → ${next.finalUrl}.`,
          detail: clip(pageBrief(next), 3200),
        };
      } catch (err) {
        return { ok: false, summary: `Browser follow failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'sys_snapshot',
    label: 'System Snapshot',
    color: '#a3e635',
    permission: 'computer',
    schema:
      '{} — real machine telemetry from the computer operator: CPU, memory, disk, load, uptime, process count.',
    async run() {
      try {
        const { systemSnapshot } = await import(
          '../mars/operators/computer-operator'
        );
        const snap = await systemSnapshot();
        return {
          ok: true,
          summary: `${snap.host}: ${snap.cpuCores} cores, ${snap.memUsedPct}% mem used, load ${snap.loadAvg}, ${snap.processes} procs.`,
          detail: clip(JSON.stringify(snap, null, 2), 2400),
        };
      } catch (err) {
        return { ok: false, summary: `Snapshot failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'process_list',
    label: 'Process List',
    color: '#84cc16',
    permission: 'computer',
    schema:
      '{"pattern"?: string, "limit"?: number} — list running processes on the host, optionally filtered by name.',
    async run(args) {
      try {
        const { processList } = await import(
          '../mars/operators/computer-operator'
        );
        const procs = await processList(s(args.pattern) || undefined, 20);
        return {
          ok: true,
          summary: `${procs.length} process(es)${s(args.pattern) ? ` matching "${s(args.pattern)}"` : ''}.`,
          detail: clip(procs.map((p) => `${p.pid} ${p.user} cpu=${p.cpu}% mem=${p.mem}% ${p.command}`).join('\n'), 2400),
        };
      } catch (err) {
        return { ok: false, summary: `Process list failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'app_launch',
    label: 'Launch App',
    color: '#facc15',
    permission: 'computer',
    schema:
      '{"command": string, "args"?: string[]} — launch a detached application on the host (guarded against self-destruction).',
    async run(args) {
      const command = s(args.command).trim();
      if (!command) return { ok: false, summary: 'command is required.' };
      try {
        const { launchApp } = await import(
          '../mars/operators/computer-operator'
        );
        const msg = await launchApp(
          command,
          Array.isArray(args.args) ? args.args.map((a) => s(a)) : []
        );
        return { ok: true, summary: msg };
      } catch (err) {
        return { ok: false, summary: `Launch failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
  {
    id: 'super_rag',
    label: 'Super RAG Query',
    color: '#c084fc',
    permission: 'knowledge',
    schema:
      '{"question": string} — the full retrieval pipeline: plan routes (Key Map / BM25 / SQL / graph / Spider web crawl), fuse + rerank, then answer with citations. Use for analytical or current questions.',
    async run(args) {
      const question = s(args.question).trim();
      if (!question) return { ok: false, summary: 'question is required.' };
      try {
        const { superRagAnswer } = await import('../venus/superrag');
        const result = await superRagAnswer({ question, audience: 'agent' });
        return {
          ok: true,
          summary: `Super RAG (${result.routes.routes.join('+')}, ${result.durationMs}ms, verdict: ${result.verification.verdict}).`,
          detail: clip(
            `${result.answer}\n\n─ EVIDENCE PACK (${result.evidence.length} items) ─\n` +
              result.evidence
                .map((it, i) => `[E${i + 1}] ${it.source} (${it.method ?? it.kind})${it.version ? ` v${it.version}` : ''}: ${it.text.slice(0, 180)}`)
                .join('\n'),
            3600
          ),
        };
      } catch (err) {
        return { ok: false, summary: `Super RAG failed: ${err instanceof Error ? err.message : 'unknown'}` };
      }
    },
  },
];

export const HQ_TOOL_BY_ID: Record<string, HqToolDef> = HQ_TOOLS.reduce(
  (acc, t) => {
    acc[t.id] = t;
    return acc;
  },
  {} as Record<string, HqToolDef>
);

export function toolSpecForModel(permissions: HqPermissions): string {
  const allowed = HQ_TOOLS.filter((t) => permissions[t.permission]);
  return allowed
    .map((t) => `- ${t.id}: ${t.schema}`)
    .join('\n');
}

/** Execute a tool by id with permission gating; returns a trace step. */
export async function executeToolStep(
  toolId: string,
  args: Record<string, unknown>,
  ctx: HqToolContext,
  idx: number
): Promise<HqStep> {
  const def = HQ_TOOL_BY_ID[toolId];
  if (!def) {
    return {
      idx,
      tool: toolId,
      toolLabel: toolId,
      color: '#71717b',
      args,
      summary: `Unknown tool "${toolId}".`,
      ok: false,
      ms: 0,
    };
  }
  if (!ctx.permissions[def.permission]) {
    return {
      idx,
      tool: toolId,
      toolLabel: def.label,
      color: def.color,
      args,
      summary: `Permission denied — this employee lacks "${def.permission}" access.`,
      ok: false,
      ms: 0,
    };
  }
  const t0 = Date.now();
  try {
    const result = await def.run(args, ctx);
    return {
      idx,
      tool: toolId,
      toolLabel: def.label,
      color: def.color,
      args,
      summary: result.summary,
      detail: result.detail,
      ok: result.ok,
      ms: Date.now() - t0,
      artifactId: result.artifactId,
    };
  } catch (err) {
    return {
      idx,
      tool: toolId,
      toolLabel: def.label,
      color: def.color,
      args,
      summary: `Tool crashed: ${err instanceof Error ? err.message : 'unknown'}`,
      ok: false,
      ms: Date.now() - t0,
    };
  }
}
