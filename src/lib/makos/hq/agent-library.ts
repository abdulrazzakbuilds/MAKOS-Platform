/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS AI HQ — the Tool/Skill Library (wshobson/agents merger, v0.9.1).
 *
 * The stitched-skill raw extraction behind the professional library:
 * 488 entries — 199 professional agent personas, 186 skill playbooks and
 * 103 command workflows, across 91 domain plugins — every one carrying
 * its original system prompt, parsed from the repo's markdown
 * definitions (YAML frontmatter + body).
 *
 * The library plugs into AI HQ two ways:
 *   • HIRE — an agent template becomes a real employee with the raw
 *     persona as its job description, permission- and tool-mapped.
 *   • ATTACH — a skill/command playbook briefs an existing employee
 *     (appended to their persona), exactly like handing them the SOP.
 *
 * Server-only: the data file is ~2.6MB and never reaches the client —
 * the API returns search-filtered summaries, full content on demand.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { db } from '@/lib/db';
import libraryData from './agent-library.data.json';

export type LibraryEntryType = 'agent' | 'skill' | 'command';

export interface LibraryEntry {
  type: LibraryEntryType;
  id: string;
  name: string;
  category: string;
  plugin: string;
  description: string;
  model: string;
  content: string;
}

export interface LibrarySummary {
  type: LibraryEntryType;
  id: string;
  name: string;
  category: string;
  description: string;
  model: string;
}

const ENTRIES = libraryData as LibraryEntry[];

/* ── category → MAKOS mapping (permission + tools + adapter) ────────── */

interface CategoryProfile {
  permissions: { computer: boolean; web: boolean; files: boolean; data: boolean; knowledge: boolean; images: boolean };
  skills: string[];
  adapter: string;
  title: string;
}

const CODE_RE = /code|backend|frontend|api|python|javascript|typescript|java|jvm|rust|systems|functional|arm|microcontroller|shell|web-scripting|blockchain|game|multi-platform|framework|refactor|migration|cleanup|scaffolding|tdd|unit-test|debug|error|dependency|reverse/i;
const DATA_RE = /data|database|analytics|quant|machine-learning|llm|finetuning|business-analyt/i;
const WEB_RE = /seo|content|marketing|social|sales|customer/i;
const DOCS_RE = /document|c4|diagram/i;
const DESIGN_RE = /ui-design|motion|accessibility/i;
const SECURITY_RE = /security|incident|compliance|hr-legal/i;
const OPS_RE = /cicd|cloud|kubernetes|deploy|observability|performance|application|payment|infra/i;
const TEAM_RE = /agent-team|orchestrat|team|conductor|ship-mate|operating-kit|review/i;

function profileFor(entry: LibraryEntry): CategoryProfile {
  const cat = `${entry.plugin} ${entry.category}`;
  if (SECURITY_RE.test(cat)) {
    return {
      permissions: { computer: true, web: true, files: true, data: false, knowledge: true, images: false },
      skills: ['shell', 'file_read', 'web_read', 'report_write'],
      adapter: 'codex',
      title: `${entry.category} Specialist`,
    };
  }
  if (CODE_RE.test(cat)) {
    return {
      permissions: { computer: true, web: true, files: true, data: true, knowledge: true, images: false },
      skills: ['shell', 'file_write', 'file_read', 'sql_query', 'web_read', 'browser_open'],
      adapter: 'claude-code',
      title: `${entry.category} Engineer`,
    };
  }
  if (DATA_RE.test(cat)) {
    return {
      permissions: { computer: true, web: false, files: true, data: true, knowledge: true, images: false },
      skills: ['sql_query', 'chart_create', 'report_write', 'knowledge_search'],
      adapter: 'codex',
      title: `${entry.category} Specialist`,
    };
  }
  if (WEB_RE.test(cat)) {
    return {
      permissions: { computer: false, web: true, files: true, data: true, knowledge: true, images: false },
      skills: ['web_search', 'web_read', 'browser_open', 'report_write', 'chart_create'],
      adapter: 'gemini',
      title: `${entry.category} Analyst`,
    };
  }
  if (DESIGN_RE.test(cat)) {
    return {
      permissions: { computer: false, web: true, files: true, data: false, knowledge: true, images: true },
      skills: ['image_generate', 'report_write', 'web_read'],
      adapter: 'zai',
      title: `${entry.category} Designer`,
    };
  }
  if (DOCS_RE.test(cat)) {
    return {
      permissions: { computer: true, web: true, files: true, data: false, knowledge: true, images: true },
      skills: ['file_write', 'file_read', 'knowledge_search', 'report_write', 'chart_create'],
      adapter: 'kimi',
      title: `${entry.category} Writer`,
    };
  }
  if (OPS_RE.test(cat)) {
    return {
      permissions: { computer: true, web: true, files: true, data: true, knowledge: true, images: false },
      skills: ['shell', 'sys_snapshot', 'process_list', 'file_read', 'report_write'],
      adapter: 'claude-code',
      title: `${entry.category} Operator`,
    };
  }
  if (TEAM_RE.test(cat)) {
    return {
      permissions: { computer: true, web: true, files: true, data: true, knowledge: true, images: false },
      skills: ['delegate_task', 'knowledge_search', 'report_write', 'shell'],
      adapter: 'openclaw',
      title: `${entry.category} Lead`,
    };
  }
  return {
    permissions: { computer: false, web: true, files: true, data: true, knowledge: true, images: false },
    skills: ['web_search', 'knowledge_search', 'sql_query', 'report_write'],
    adapter: 'zai',
    title: `${entry.category} Specialist`,
  };
}

/** Model mapping: the repo's opus/sonnet/haiku tiers onto the house GLM fleet. */
function mapModel(model: string): string {
  if (model === 'haiku') return 'glm-4-air';
  return 'glm-4-plus';
}

/* ── queries ───────────────────────────────────────────────────────── */

export function libraryStats(): {
  total: number;
  agents: number;
  skills: number;
  commands: number;
  categories: number;
  source: string;
} {
  return {
    total: ENTRIES.length,
    agents: ENTRIES.filter((e) => e.type === 'agent').length,
    skills: ENTRIES.filter((e) => e.type === 'skill').length,
    commands: ENTRIES.filter((e) => e.type === 'command').length,
    categories: new Set(ENTRIES.map((e) => e.category)).size,
    source: 'MAKOS Professional Library',
  };
}

export function libraryCategories(): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const e of ENTRIES) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

export function listLibrary(args: {
  search?: string;
  type?: LibraryEntryType;
  category?: string;
  limit?: number;
  offset?: number;
}): { entries: LibrarySummary[]; total: number } {
  const search = (args.search ?? '').trim().toLowerCase();
  let pool = ENTRIES;
  if (args.type) pool = pool.filter((e) => e.type === args.type);
  if (args.category) pool = pool.filter((e) => e.category === args.category);
  if (search) {
    pool = pool.filter(
      (e) =>
        e.name.toLowerCase().includes(search) ||
        e.category.toLowerCase().includes(search) ||
        e.description.toLowerCase().includes(search)
    );
  }
  const offset = Math.max(0, args.offset ?? 0);
  const limit = Math.min(60, Math.max(1, args.limit ?? 24));
  return {
    entries: pool.slice(offset, offset + limit).map((e) => ({
      type: e.type,
      id: e.id,
      name: e.name,
      category: e.category,
      description: e.description,
      model: e.model,
    })),
    total: pool.length,
  };
}

export function getEntry(id: string): LibraryEntry | null {
  return ENTRIES.find((e) => e.id === id) ?? null;
}

/* ── actions ───────────────────────────────────────────────────────── */

function prettyName(name: string): string {
  return name
    .split(/[-_]/)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

async function uniqueName(base: string): Promise<string> {
  let name = base;
  let n = 2;
  while (await db.hqEmployee.findFirst({ where: { name } })) {
    name = `${base} ${n++}`;
  }
  return name;
}

/**
 * HIRE: an agent template becomes a real employee. The template's RAW
 * system prompt becomes the employee persona (the actual value of the
 * extraction), permissions and skills are mapped from its domain, and
 * the model tier maps onto the house GLM fleet.
 */
export async function hireFromLibrary(args: {
  id: string;
  nameOverride?: string;
  budgetCents?: number;
}): Promise<{ employeeId: string; name: string; personaChars: number }> {
  const entry = getEntry(args.id);
  if (!entry) throw new Error('Library entry not found.');
  if (entry.type !== 'agent') throw new Error('Only agent templates can be hired — skills attach to existing employees.');

  const profile = profileFor(entry);
  const name = await uniqueName(
    (args.nameOverride?.trim() || prettyName(entry.name)).slice(0, 40)
  );

  const employee = await db.hqEmployee.create({
    data: {
      name,
      title: profile.title.slice(0, 60),
      adapter: profile.adapter,
      model: mapModel(entry.model),
      persona: entry.content,
      avatarColor: avatarFor(entry),
      status: 'active',
      skillsJson: JSON.stringify(profile.skills),
      permissionsJson: JSON.stringify(profile.permissions),
      budgetCents: args.budgetCents ?? 20000,
    },
  });

  await db.hqActivity.create({
    data: {
      kind: 'hire',
      actor: 'operator',
      color: avatarFor(entry),
      message: `Hired ${name} from the library — ${entry.name} (${entry.category}).`,
    },
  });

  return { employeeId: employee.id, name, personaChars: entry.content.length };
}

/**
 * ATTACH: a skill or command playbook briefs an existing employee —
 * the playbook is appended to their persona like handing over the SOP.
 */
export async function attachToEmployee(args: {
  id: string;
  employeeId: string;
}): Promise<{ employeeId: string; personaChars: number }> {
  const entry = getEntry(args.id);
  if (!entry) throw new Error('Library entry not found.');
  const employee = await db.hqEmployee.findUnique({ where: { id: args.employeeId } });
  if (!employee) throw new Error('Employee not found.');

  const brief = [
    '',
    '─ ATTACHED PLAYBOOK ─────────────────────────────',
    `Skill: ${entry.name} (${entry.category}, from the professional library)`,
    '',
    entry.content.slice(0, 4000),
    '─────────────────────────────────────────────────',
  ].join('\n');

  await db.hqEmployee.update({
    where: { id: employee.id },
    data: { persona: `${employee.persona}\n${brief}`.slice(0, 24000) },
  });

  await db.hqActivity.create({
    data: {
      kind: 'hire',
      actor: 'operator',
      color: employee.avatarColor,
      message: `Briefed ${employee.name} with the "${entry.name}" playbook.`,
    },
  });

  return { employeeId: employee.id, personaChars: brief.length };
}

/** Deterministic avatar color per entry (stable across restarts). */
function avatarFor(entry: LibraryEntry): string {
  const palette = ['#5eead4', '#f59e0b', '#f43f5e', '#a78bfa', '#38bdf8', '#34d399', '#fb923c', '#e879f9'];
  let hash = 0;
  for (const ch of entry.id) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return palette[Math.abs(hash) % palette.length];
}
