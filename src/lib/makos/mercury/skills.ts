// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mercury/skills.ts — The Skill system.
// Port of the data-plane's `kernel_skill` concept: reusable domain-specific analysis
// packages defined as declarative definitions (prompt + parameter schema +
// steps), dynamically loaded from the database, versioned and usage-tracked.
// Built-in skills ship with the kernel (the data-plane "community skills" DNA).
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { llmProxy } from '../core/llm-proxy';

export interface SkillParam {
  name: string;
  type: 'string' | 'number' | 'sql' | 'text';
  description: string;
  required: boolean;
}

export interface SkillDefinition {
  prompt: string;
  params: SkillParam[];
  steps?: string[];
}

export interface SkillExecutionArgs {
  slug: string;
  inputs: Record<string, string | number>;
  workspaceId?: string;
  threadId?: string;
  /** Optional pre-fetched context (e.g. a query result payload) */
  context?: Record<string, unknown>;
}

export interface SkillExecutionResult {
  slug: string;
  name: string;
  output: string;
  durationMs: number;
}

/** Built-in kernel skills (the data-plane skill marketplace seed set). */
export const BUILTIN_SKILLS: Array<{
  slug: string;
  name: string;
  description: string;
  category: string;
  plane: string;
  icon: string;
  definition: SkillDefinition;
}> = [
  {
    slug: 'sql-explainer',
    name: 'SQL Explainer',
    description: 'Explains any SQL query clause-by-clause in plain English.',
    category: 'data',
    plane: 'mercury',
    icon: '🧭',
    definition: {
      prompt:
        'Explain the following SQL query clause-by-clause in plain English. Identify tables, joins, filters, aggregations and the overall business question it answers. Suggest one optimization if relevant.\n\nSQL:\n{{sql}}',
      params: [{ name: 'sql', type: 'sql', description: 'The SQL statement to explain', required: true }],
    },
  },
  {
    slug: 'data-profiler',
    name: 'Data Profiler',
    description: 'Profiles a query result: distributions, nulls, outliers, data quality signals.',
    category: 'data',
    plane: 'mercury',
    icon: '🔬',
    definition: {
      prompt:
        'You are a data quality engineer. Profile this dataset and report: row/column counts, column types, null rates, distinct counts, min/max/mean for numerics, top values for categoricals, and 3 data-quality risks.\n\nDataset (JSON):\n{{dataset}}',
      params: [{ name: 'dataset', type: 'text', description: 'Query result as JSON', required: true }],
    },
  },
  {
    slug: 'anomaly-detector',
    name: 'Anomaly Detector',
    description: 'Detects statistical anomalies in a numeric series using z-scores and trend breaks.',
    category: 'data',
    plane: 'mercury',
    icon: '🚨',
    definition: {
      prompt:
        'Analyze the numeric series below. Compute z-scores, flag points beyond 2σ, identify trend breaks and seasonality hints, then summarize anomalies in a markdown table followed by a short narrative.\n\nSeries (JSON rows):\n{{dataset}}',
      params: [{ name: 'dataset', type: 'text', description: 'Rows containing a numeric metric', required: true }],
    },
  },
  {
    slug: 'kpi-narrative',
    name: 'KPI Narrative',
    description: 'Turns a KPI result set into an executive-ready narrative with drivers.',
    category: 'data',
    plane: 'mercury',
    icon: '📈',
    definition: {
      prompt:
        'Write an executive summary from the KPI data below. Structure: headline, key drivers, risks, recommended actions. Be quantitative and concise.\n\nKPI data:\n{{dataset}}',
      params: [{ name: 'dataset', type: 'text', description: 'KPI rows as JSON', required: true }],
    },
  },
  {
    slug: 'schema-architect',
    name: 'Schema Architect',
    description: 'Reviews a schema and proposes normalization, indexes and modeling improvements.',
    category: 'data',
    plane: 'mercury',
    icon: '🏛️',
    definition: {
      prompt:
        'Review this database schema. Propose: missing primary/foreign keys, normalization issues, index recommendations, and a short prioritized action list.\n\nSchema:\n{{schema}}',
      params: [{ name: 'schema', type: 'text', description: 'Schema definition text', required: true }],
    },
  },
  {
    slug: 'doc-summarizer',
    name: 'Document Summarizer',
    description: 'Condenses long documents into structured briefs with entities and actions.',
    category: 'knowledge',
    plane: 'venus',
    icon: '📝',
    definition: {
      prompt:
        'Summarize the document below into: 1) one-paragraph brief, 2) key entities, 3) numbered action items, 4) open questions.\n\nDocument:\n{{text}}',
      params: [{ name: 'text', type: 'text', description: 'Document content', required: true }],
    },
  },
  {
    slug: 'sop-compiler',
    name: 'SOP Compiler',
    description: 'Converts a procedure description into a step-by-step executable SOP.',
    category: 'action',
    plane: 'mars',
    icon: '🛠️',
    definition: {
      prompt:
        'Convert the procedure below into a numbered SOP with preconditions, steps, verification points and rollback actions. Output as markdown.\n\nProcedure:\n{{text}}',
      params: [{ name: 'text', type: 'text', description: 'Procedure description', required: true }],
    },
  },
];

/** Register/refresh built-in skills (idempotent upsert). */
export async function ensureBuiltinSkills(): Promise<void> {
  for (const skill of BUILTIN_SKILLS) {
    await db.skill.upsert({
      where: { slug: skill.slug },
      create: {
        slug: skill.slug,
        name: skill.name,
        description: skill.description,
        category: skill.category,
        plane: skill.plane,
        icon: skill.icon,
        definitionJson: JSON.stringify(skill.definition),
        isBuiltin: true,
      },
      update: {
        name: skill.name,
        description: skill.description,
        definitionJson: JSON.stringify(skill.definition),
      },
    });
  }
}

/** Render a skill prompt by substituting {{param}} inputs. */
function renderPrompt(template: string, inputs: Record<string, string | number>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) =>
    inputs[key] !== undefined ? String(inputs[key]) : `{{${key}: MISSING}}`
  );
}

/** Execute a skill by slug with validated inputs. */
export async function runSkill(args: SkillExecutionArgs): Promise<SkillExecutionResult> {
  const t0 = Date.now();
  const skill = await db.skill.findUnique({ where: { slug: args.slug } });
  if (!skill) throw new Error(`Skill "${args.slug}" not found.`);
  if (!skill.enabled) throw new Error(`Skill "${skill.name}" is disabled.`);

  const definition = JSON.parse(skill.definitionJson) as SkillDefinition;
  const inputs: Record<string, string | number> = { ...args.inputs };
  for (const param of definition.params ?? []) {
    if (param.required && inputs[param.name] === undefined) {
      throw new Error(`Missing required parameter "${param.name}" for skill "${skill.name}".`);
    }
  }

  const prompt = renderPrompt(definition.prompt, inputs);
  const contextBlock = args.context
    ? `\n\nAdditional context:\n${JSON.stringify(args.context).slice(0, 4000)}`
    : '';

  const response = await llmProxy.complete({
    plane: skill.plane === 'venus' ? 'venus' : skill.plane === 'mars' ? 'mars' : skill.plane === 'core' ? 'core' : 'mercury',
    threadId: args.threadId,
    messages: [
      {
        role: 'system',
        content:
          'You are executing a MAKOS data-intelligence skill. Follow the skill instructions precisely. Reply in clean markdown.',
      },
      { role: 'user', content: `${prompt}${contextBlock}` },
    ],
  });

  await db.skill.update({
    where: { id: skill.id },
    data: { usageCount: { increment: 1 } },
  });

  return {
    slug: skill.slug,
    name: skill.name,
    output: response.content,
    durationMs: Date.now() - t0,
  };
}
