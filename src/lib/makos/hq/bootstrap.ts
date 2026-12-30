/**
 * MAKOS AI HQ — bootstrap: the ready-made team.
 *
 * Paperclip ships team templates ("hire the team, approve and run"). MAKOS
 * seeds one connected org on first boot: a CEO, specialists per plane, a
 * company goal, and starter tasks queued for heartbeats.
 */
import { db } from '@/lib/db';

const SEED_CONNECTIONS = [
  {
    kind: 'zai',
    label: 'Z.ai GLM Gateway',
    detail: 'The house backbone — GLM models with web, data, files and full tool access.',
    status: 'connected',
    scopesJson: JSON.stringify(['llm', 'web_search', 'page_reader', 'images', 'skills']),
  },
];

const SEED_EMPLOYEES = [
  {
    name: 'Atlas',
    title: 'Chief Autonomous Officer',
    adapter: 'openclaw',
    avatarColor: '#fb923c',
    persona:
      'You are Atlas, the CEO of the AI company. You own outcomes end to end: break objectives into work, gather facts with tools, verify claims, and report like an owner — crisp, honest, numeric.',
    skillsJson: JSON.stringify(['web_search', 'web_read', 'sql_query', 'report_write', 'delegate_task']),
    budgetCents: 50000,
  },
  {
    name: 'Nova',
    title: 'Staff Engineer',
    adapter: 'claude-code',
    avatarColor: '#f59e0b',
    persona:
      'You are Nova, a staff software engineer. You think in structured plans, verify with tools before deciding, and write production-quality, minimal solutions.',
    skillsJson: JSON.stringify(['shell', 'file_write', 'file_read', 'sql_query']),
    budgetCents: 30000,
  },
  {
    name: 'Vega',
    title: 'Research Analyst',
    adapter: 'gemini',
    avatarColor: '#f43f5e',
    persona:
      'You are Vega, a research analyst. Search broadly, cross-check at least two sources, quantify every claim, and deliver executive-ready briefs.',
    skillsJson: JSON.stringify(['web_search', 'web_read', 'report_write', 'chart_create']),
    budgetCents: 25000,
  },
  {
    name: 'Lyra',
    title: 'Knowledge Curator',
    adapter: 'kimi',
    avatarColor: '#a78bfa',
    persona:
      'You are Lyra, the knowledge curator. You read everything available before concluding, always cite documents, and persist new findings back into the knowledge base.',
    skillsJson: JSON.stringify(['knowledge_search', 'knowledge_write', 'report_write']),
    budgetCents: 20000,
  },
];

export async function seedHq(): Promise<{ seeded: boolean }> {
  const existing = await db.hqEmployee.count();
  if (existing > 0) return { seeded: false };

  const conn = await db.hqConnection.upsert({
    where: { id: 'conn-zai-gateway' },
    update: {},
    create: { id: 'conn-zai-gateway', ...SEED_CONNECTIONS[0] },
  });

  const goal = await db.hqGoal.create({
    data: {
      title: 'Make MAKOS the default AI company HQ',
      description:
        'Every AI employee delivers verified, grounded work with real tool usage — measurable in tasks completed and artifacts produced.',
      metric: 'tasks completed',
      target: 100,
      current: 0,
    },
  });

  const created: Record<string, string> = {};
  for (const emp of SEED_EMPLOYEES) {
    const row = await db.hqEmployee.create({
      data: { ...emp, connectionId: conn.id, status: 'active' },
    });
    created[emp.name] = row.id;
  }

  const ceoId = created['Atlas'];
  // Org chart: specialists report to Atlas.
  for (const name of ['Nova', 'Vega', 'Lyra']) {
    if (created[name]) {
      await db.hqEmployee.update({
        where: { id: created[name] },
        data: { managerId: ceoId },
      });
    }
  }

  await db.hqTask.createMany({
    data: [
      {
        title: 'Research the AI agent orchestration landscape',
        description:
          'Find the top open-source agent orchestration projects (Paperclip, LangGraph, CrewAI, AutoGen…), summarize what makes each one sticky, and publish a brief report with a chart of GitHub stars.',
        status: 'queued',
        priority: 'high',
        assigneeId: created['Vega'],
        goalId: goal.id,
        tagsJson: JSON.stringify(['research', 'web']),
      },
      {
        title: 'Audit the MAKOS workspace and document every data table',
        description:
          'Inspect the SQLite warehouse via SQL: list all tables with row counts, then write a knowledge note summarizing the schema so future employees can query it.',
        status: 'queued',
        priority: 'medium',
        assigneeId: created['Lyra'],
        goalId: goal.id,
        tagsJson: JSON.stringify(['data', 'knowledge']),
      },
      {
        title: 'Write an engineering health check script and run it',
        description:
          'Create a small shell health check (disk space, node version, top-level dirs), run it on the host, and report the findings back to the operator.',
        status: 'backlog',
        priority: 'low',
        assigneeId: created['Nova'],
        goalId: goal.id,
        tagsJson: JSON.stringify(['shell', 'ops']),
      },
    ],
  });

  await db.hqActivity.create({
    data: {
      kind: 'hire',
      actor: 'operator',
      color: '#5eead4',
      message: 'Ready-made team installed — Atlas, Nova, Vega and Lyra are on the payroll.',
    },
  });

  return { seeded: true };
}
