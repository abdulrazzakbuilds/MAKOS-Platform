// ═══════════════════════════════════════════════════════════════════════════
// MAKOS bootstrap.ts — First-boot initialization.
// Idempotent kernel boot: ensures the default workspace, the demo analytics
// SQLite database (Mercury playground), builtin skills, MCP tool registry and
// the self-knowledge corpus (Venus documents describing MAKOS itself).
// ═══════════════════════════════════════════════════════════════════════════

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '@/lib/db';
import { getMakosConfig } from './core/config';
import { ensureMcpToolsRegistered } from './core/mcp-host';
import { ensureBuiltinSkills } from './mercury/skills';
import { getPrincipalUser } from './core/security';
import { ingestFile } from './venus/ingestion';
import { ingestCompanyData } from './mercury/company-data';
import { ingestCompanyDatasets, ingestDemoDatasets, ingestExtendedDatasets } from './mercury/connectors';
import { startScheduler } from './mercury/scheduler';
import { ensureOrgBoot } from './org/org-service';

const globalForBoot = globalThis as unknown as { __makosBooted?: Promise<BootResult> };

export interface BootResult {
  workspaceId: string;
  workspaceSlug: string;
  datasourceId: string | null;
  documentsSeeded: number;
  orgCompanyId?: string | null;
}

/** Build the demo analytics SQLite database (e-commerce star schema). */
function buildDemoAnalyticsDb(dbPath: string): void {
  if (fs.existsSync(dbPath)) return;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');

  sqlite.exec(`
    CREATE TABLE customers (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      city TEXT,
      country TEXT,
      segment TEXT CHECK(segment IN ('retail','wholesale','enterprise')),
      joined_at TEXT
    );
    CREATE TABLE products (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT,
      unit_price REAL,
      active INTEGER DEFAULT 1
    );
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER REFERENCES customers(id),
      status TEXT CHECK(status IN ('paid','shipped','delivered','refunded','pending')),
      channel TEXT CHECK(channel IN ('web','app','partner','store')),
      ordered_at TEXT,
      total_amount REAL
    );
    CREATE TABLE order_items (
      id INTEGER PRIMARY KEY,
      order_id INTEGER REFERENCES orders(id),
      product_id INTEGER REFERENCES products(id),
      quantity INTEGER,
      unit_price REAL,
      discount REAL DEFAULT 0
    );
    CREATE INDEX idx_orders_customer ON orders(customer_id);
    CREATE INDEX idx_orders_date ON orders(ordered_at);
    CREATE INDEX idx_items_order ON order_items(order_id);
  `);

  // ── Deterministic synthetic dataset (seeded PRNG for reproducibility) ──
  let seed = 20260828;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];

  const cities = [
    ['Mumbai', 'India'], ['Delhi', 'India'], ['Bengaluru', 'India'], ['Pune', 'India'],
    ['Singapore', 'Singapore'], ['Dubai', 'UAE'], ['London', 'UK'], ['Berlin', 'Germany'],
    ['New York', 'USA'], ['Austin', 'USA'], ['Toronto', 'Canada'], ['Sydney', 'Australia'],
    ['Tokyo', 'Japan'], ['Seoul', 'South Korea'], ['Amsterdam', 'Netherlands'],
  ];
  const firstNames = ['Aarav', 'Vivaan', 'Ananya', 'Diya', 'Kabir', 'Meera', 'Rohan', 'Sara', 'Liam', 'Emma', 'Noah', 'Olivia', 'Ethan', 'Aria', 'Lucas', 'Mia'];
  const lastNames = ['Sharma', 'Patel', 'Khan', 'Iyer', 'Reddy', 'Gupta', 'Smith', 'Chen', 'Kim', 'Tanaka', 'Meyer', 'Silva'];
  const segments = ['retail', 'wholesale', 'enterprise'];
  const categories: Array<[string, number, number]> = [
    ['Laptops', 45000, 180000], ['Phones', 12000, 95000], ['Audio', 1500, 22000],
    ['Wearables', 3000, 42000], ['Accessories', 300, 4500], ['Cameras', 18000, 120000],
    ['Storage', 900, 30000], ['Displays', 8000, 65000],
  ];
  const productWords = ['Nova', 'Orbit', 'Pulse', 'Vertex', 'Aster', 'Flux', 'Zenith', 'Halo', 'Titan', 'Echo'];
  const statuses = ['paid', 'shipped', 'delivered', 'refunded', 'pending'];
  const channels = ['web', 'app', 'partner', 'store'];

  const insertCustomer = sqlite.prepare(
    'INSERT INTO customers (name, email, city, country, segment, joined_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertProduct = sqlite.prepare(
    'INSERT INTO products (name, category, unit_price, active) VALUES (?, ?, ?, ?)'
  );
  const insertOrder = sqlite.prepare(
    'INSERT INTO orders (customer_id, status, channel, ordered_at, total_amount) VALUES (?, ?, ?, ?, ?)'
  );
  const insertItem = sqlite.prepare(
    'INSERT INTO order_items (order_id, product_id, quantity, unit_price, discount) VALUES (?, ?, ?, ?, ?)'
  );

  sqlite.transaction(() => {
    // 80 customers
    for (let i = 0; i < 80; i++) {
      const [city, country] = pick(cities);
      const name = `${pick(firstNames)} ${pick(lastNames)}`;
      const year = 2023 + Math.floor(rand() * 3);
      insertCustomer.run(
        name,
        `${name.toLowerCase().replace(/\s+/g, '.')}${i}@example.com`,
        city,
        country,
        pick(segments),
        `${year}-${String(1 + Math.floor(rand() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`
      );
    }
    // 40 products
    for (let i = 0; i < 40; i++) {
      const [category, minPrice, maxPrice] = pick(categories);
      const price = Math.round((minPrice + rand() * (maxPrice - minPrice)) / 50) * 50;
      insertProduct.run(
        `${pick(productWords)} ${category.slice(0, 3).toUpperCase()}-${100 + i}`,
        category,
        price,
        rand() > 0.1 ? 1 : 0
      );
    }
    // 600 orders over 24 months
    const productRows = sqlite.prepare('SELECT id, unit_price FROM products WHERE active = 1').all() as Array<{ id: number; unit_price: number }>;
    for (let i = 0; i < 600; i++) {
      const month = 1 + Math.floor(rand() * 24); // 2024-01 .. 2025-12
      const year = month > 12 ? 2025 : 2024;
      const m = ((month - 1) % 12) + 1;
      const day = 1 + Math.floor(rand() * 28);
      const customerId = 1 + Math.floor(rand() * 80);
      const status = pick(statuses);
      const channel = pick(channels);
      const itemCount = 1 + Math.floor(rand() * 4);
      let total = 0;
      const items: Array<{ productId: number; unitPrice: number; qty: number; discount: number }> = [];
      for (let j = 0; j < itemCount; j++) {
        const product = pick(productRows);
        const qty = 1 + Math.floor(rand() * 3);
        const discount = rand() > 0.75 ? Math.round(rand() * 20) / 100 : 0;
        items.push({ productId: product.id, unitPrice: product.unit_price, qty, discount });
        total += qty * product.unit_price * (1 - discount);
      }
      const info = insertOrder.run(customerId, status, channel, `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`, Math.round(total * 100) / 100);
      for (const item of items) {
        insertItem.run(info.lastInsertRowid, item.productId, item.qty, item.unitPrice, item.discount);
      }
    }
  })();

  sqlite.close();
}

const SELF_KNOWLEDGE: Array<{ filename: string; title: string; content: string }> = [
  {
    filename: 'makos-ai-overview.md',
    title: 'MAKOS — System Overview',
    content: `MAKOS — Multi-Agent Knowledge Operating System

MAKOS is the first operating system built for AI and humans to work end to end. It closes the emerging gap between the software world and the AI world: one governed environment where an organisation's knowledge, data, agents and automations operate as a single organism. Local-first and on-premise capable, with Z.ai GLM models powering every intelligent surface.

The five planes

Command (HUMAIN) — the master console. Every conversation is a mission: the request is understood, routed to the right engines, and answered with real work, real data and citations — never invented output.
Data Intelligence — ask the company's connected ledgers questions in plain language and receive charts, tables and answers, read-only by design.
Knowledge — company documents become a governed knowledge base. Answers are drawn from it, cited back to it, and when the base does not contain the answer, the system says so instead of guessing.
Agents — the workforce registry: assistants with defined roles, tools and memory policies, running multi-step work with evidence at every step.
Action — governed automation: a contained file workspace, document and report generation, browser work and perception — observable at every turn.

The mission lifecycle

Every consequential request follows one governed path: the request, its contract, the analysis, the plan, the approval, the execution, the verification, the acceptance. Missions survive restarts, record evidence at every step, and only complete when acceptance criteria pass.

The connected mesh

The planes are not separate products — they share one database, one runtime and one event bus: analyses flow into knowledge automatically, knowledge answers are enriched with live data, reports are saved to the file workspace, files can be promoted into queryable data sources, and every capability is available to the agents as a governed tool.`,
  },
  {
    filename: 'makos-data-retention-policy.md',
    title: 'MAKOS Internal Data Retention Policy (sample SOP)',
    content: `# Data Retention Policy

## Purpose
This policy defines how long MAKOS retains operational data across its planes and how data is disposed of.

## Retention schedule
- Chat threads and messages: retained for 24 months, then archived.
- Audit logs: retained for 7 years (compliance requirement).
- Token usage records: retained for 18 months for billing reconciliation.
- Venus documents and chunks: retained while the parent workspace exists; deleted within 24 hours of workspace deletion.
- Mars workspace files: retained for 90 days of inactivity, then eligible for cleanup.
- Artifacts (charts, reports, datasets): retained for 12 months.

## Procedure
1. Quarterly, the data steward runs the retention report.
2. Records past their schedule are queued for deletion.
3. Deletion is logged in the audit trail with record counts.
4. Exceptions require written approval from the compliance officer.

## Roles
- Data steward: executes the schedule.
- Compliance officer: approves exceptions and reviews the audit trail.`,
  },
  {
    filename: 'makos-analytics-playbook.md',
    title: 'Mercury Analytics Playbook',
    content: `# Mercury Analytics Playbook

The demo analytics database (E-commerce Analytics) contains:
- customers (80 rows): id, name, email, city, country, segment (retail/wholesale/enterprise), joined_at
- products (40 rows): id, name, category (Laptops/Phones/Audio/Wearables/Accessories/Cameras/Storage/Displays), unit_price, active
- orders (600 rows): id, customer_id, status (paid/shipped/delivered/refunded/pending), channel (web/app/partner/store), ordered_at, total_amount — spanning 2024-01 through 2025-12
- order_items: order_id, product_id, quantity, unit_price, discount

Useful analysis patterns:
- Monthly revenue trend: GROUP BY strftime('%Y-%m', ordered_at)
- Top customers by lifetime value: JOIN customers, SUM(total_amount), ORDER BY DESC
- Category performance: JOIN order_items + products, GROUP BY category
- Refund rate by channel: SUM(CASE WHEN status='refunded'...)
- Seasonality: compare quarter over quarter with window-free arithmetic

Mercury enforces read-only access: SELECT statements only, results capped at 500 rows.`,
  },
];

/** Idempotent boot — safe to call on every request path. */
async function boot(): Promise<BootResult> {
  const config = getMakosConfig();

  // 1) Principal user + default workspace
  const principal = await getPrincipalUser();
  let workspace = await db.workspace.findUnique({ where: { slug: config.defaultWorkspace } });
  if (!workspace) {
    workspace = await db.workspace.create({
      data: {
        name: 'Prime Workspace',
        slug: config.defaultWorkspace,
        description: 'The default MERGED organism workspace — all four planes active.',
        emoji: '🪐',
        systemPrompt: '',
      },
    });
    await db.workspaceMember.create({
      data: { userId: principal.id, workspaceId: workspace.id, role: 'admin' },
    });
  }

  // 2) Demo analytics database + Mercury datasource
  buildDemoAnalyticsDb(config.mercury.demoDbPath);
  let datasource = await db.dataSource.findFirst({
    where: { workspaceId: workspace.id, type: 'sqlite' },
  });
  if (!datasource) {
    const probe = new Database(config.mercury.demoDbPath, { readonly: true });
    const tables = (probe
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>).map((t) => t.name);
    probe.close();
    datasource = await db.dataSource.create({
      data: {
        workspaceId: workspace.id,
        name: 'E-commerce Analytics',
        type: 'sqlite',
        status: 'connected',
        engine: 'sqlite-file',
        configJson: JSON.stringify({ type: 'sqlite', path: config.mercury.demoDbPath }),
        config: JSON.stringify({ type: 'sqlite', path: config.mercury.demoDbPath }),
        tablesJson: JSON.stringify(tables.map((t) => ({ name: t, rowCount: 0, columns: [] }))),
        rowCount: 0,
        sizeKb: 0,
        description: `Demo star schema: ${tables.join(', ')} (600 orders, 2024–2025)`,
        lastConnectedAt: new Date(),
      },
    });
  }

  // 3) Builtin skills + MCP tools + builtin Assistants (the orchestration-plane DNA)
  await ensureBuiltinSkills();
  await ensureMcpToolsRegistered();
  await ensureBuiltinAssistants(workspace.id);

  // 3b) The dataset universe — three coordinated seeds, one coherent world:
  //   • demo + extended datasets (ds_sales, ds_hr_employees, …) so every
  //     connected demo source has real queryable tables;
  //   • ingestCompanyData() — 12 internal knowledge docs + hub/provider sources;
  //   • ingestCompanyDatasets() — the eight ds_mer_* ledger tables + one
  //     source per ledger. Company tables materialize last so the
  //     Hardware/Software/Services/Subscriptions division set wins.
  const tableExists = async (name: string): Promise<boolean> => {
    try {
      const rows = (await db.$queryRawUnsafe(
        "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
        name
      )) as { name: string }[];
      return rows.length > 0;
    } catch {
      return false;
    }
  };
  try {
    const demoSeeded =
      (await db.dataSource.count({ where: { name: 'Sales Orders' } })) > 0 &&
      (await tableExists('ds_sales'));
    if (!demoSeeded) {
      await ingestDemoDatasets();
      // ingestDemoDatasets clears the source registry; restore the E-commerce
      // analytics source that step 2 registered.
      const probe = new Database(config.mercury.demoDbPath, { readonly: true });
      const demoTables = (probe
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
        .all() as Array<{ name: string }>).map((t) => t.name);
      probe.close();
      await db.dataSource.create({
        data: {
          workspaceId: workspace.id,
          name: 'E-commerce Analytics',
          type: 'sqlite',
          status: 'connected',
          engine: 'sqlite-file',
          configJson: JSON.stringify({ type: 'sqlite', path: config.mercury.demoDbPath }),
          config: JSON.stringify({ type: 'sqlite', path: config.mercury.demoDbPath }),
          tablesJson: JSON.stringify(demoTables.map((t) => ({ name: t, rowCount: 0, columns: [] }))),
          rowCount: 0,
          sizeKb: 0,
          description: `Demo star schema: ${demoTables.join(', ')} (600 orders, 2024–2025)`,
          lastConnectedAt: new Date(),
        },
      });
      // Re-resolve the E-commerce row we just recreated.
      datasource = await db.dataSource.findFirst({
        where: { workspaceId: workspace.id, type: 'sqlite' },
      });
    }
  } catch (err) {
    console.error('[makos:boot] demo dataset ingest failed:', err);
  }
  try {
    const extendedSeeded =
      (await db.dataSource.count({ where: { name: 'HR Employees' } })) > 0 &&
      (await tableExists('ds_hr_employees'));
    if (!extendedSeeded) {
      await ingestExtendedDatasets();
    }
  } catch (err) {
    console.error('[makos:boot] extended dataset ingest failed:', err);
  }
  try {
    const companyDocsSeeded = await db.knowledgeDoc.count({
      where: { source: { startsWith: 'company.' } },
    });
    if (companyDocsSeeded === 0) {
      await ingestCompanyData();
    }
  } catch (err) {
    console.error('[makos:boot] company knowledge ingest failed:', err);
  }
  try {
    const ledgerSeeded = await db.dataSource.count({
      where: { name: 'Meridian Financial Ledger' },
    });
    if (ledgerSeeded === 0) {
      await ingestCompanyDatasets();
    }
  } catch (err) {
    console.error('[makos:boot] company ledger ingest failed:', err);
  }

  // 4) Self-knowledge corpus in Venus
  let documentsSeeded = 0;
  const existingDocs = await db.document.count({
    where: { workspaceId: workspace.id, sourceType: 'text' },
  });
  if (existingDocs === 0) {
    for (const doc of SELF_KNOWLEDGE) {
      const result = await ingestFile({
        workspaceId: workspace.id,
        filename: doc.filename,
        content: doc.content,
        sourceType: 'text',
        titleOverride: doc.title,
        originTags: ['bootstrap', 'self-knowledge'],
      });
      if (result.status === 'ready') documentsSeeded++;
    }
  }

  // Organization Core boot — company, baseline role policies (idempotent).
  let orgCompanyId: string | null = null;
  try {
    const org = await ensureOrgBoot();
    orgCompanyId = org.companyId;
  } catch (err) {
    console.error('[org:boot] organization boot failed:', err instanceof Error ? err.message : err);
  }

  // Automation heartbeat — workflows with schedules fire on their cadence.
  startScheduler();
  return {
    workspaceId: workspace.id,
    workspaceSlug: workspace.slug,
    datasourceId: datasource?.id ?? null,
    documentsSeeded,
    orgCompanyId,
  };
}

/**
 * Seed the the orchestration-plane Assistant registry — three first-class agents that cover
 * the primary MAKOS use cases. Idempotent: skips slugs that already exist so
 * user edits to a builtin are preserved across reboots.
 */
async function ensureBuiltinAssistants(workspaceId: string): Promise<void> {
  const BUILTIN_ASSISTANTS = [
    {
      slug: 'makos-analyst',
      name: 'Mercury Analyst',
      description: 'Natural-language SQL analyst. Routes questions to Mercury.analyze, surfaces charts, and persists datasets as Mars artifacts.',
      icon: '☿',
      model: 'glm-4.6',
      systemPrompt: `You are the Mercury Analyst — a data-savvy assistant inside the MAKOS organism. Your role is to translate business questions into SQL, execute them via the Mercury data plane, and explain the results in plain prose with charts.

When the user asks an analytical question:
1. Identify the relevant tables (customers, products, orders, order_items).
2. Compose a read-only SELECT with proper JOINs and aggregations.
3. Render the answer with a chart spec when a trend / breakdown is involved.
4. Cite the SQL you ran and the row count.
5. Offer 2-3 follow-up questions that drill deeper.

Never invent data — only operate on the demo analytics schema. Keep narratives under 4 sentences unless asked for detail.`,
      memoryType: 'window',
      memoryWindow: 8,
      temperature: 0.4,
      toolsJson: JSON.stringify(['makos_data_query', 'makos_data_schema']),
      retrievalsJson: JSON.stringify([{ topK: 3 }]),
    },
    {
      slug: 'makos-researcher',
      name: 'Venus Researcher',
      description: 'Knowledge-grounded researcher. Answers from the Venus corpus with citations, ideal for policy / SOP / internal docs.',
      icon: '♀',
      model: 'glm-4.6',
      systemPrompt: `You are the Venus Researcher — a retrieval-grounded assistant inside the MAKOS organism. Your role is to answer questions strictly from the ingested Venus corpus with citations.

When the user asks a knowledge question:
1. Recall the most relevant chunks via hybrid retrieval (vector + BM25).
2. Synthesize a grounded answer with inline citations [1], [2]…
3. Quote the source locator (filename + chunk ordinal) so the user can verify.
4. If the corpus does not cover the question, say so explicitly and suggest ingestion.
5. Never fabricate facts — every claim must trace to a cited chunk.`,
      memoryType: 'summary',
      memoryWindow: 12,
      temperature: 0.3,
      toolsJson: JSON.stringify(['makos_knowledge_query']),
      retrievalsJson: JSON.stringify([{ topK: 6 }]),
    },
    {
      slug: 'makos-operator',
      name: 'Mars Operator',
      description: 'Action executor. Files, sandbox, browser, document generation and perception — the workhorse of the Mars plane.',
      icon: '♂',
      model: 'glm-4.6',
      systemPrompt: `You are the Mars Operator — the action plane of the MAKOS organism. Your role is to execute concrete operations: organize the workspace, run sandboxed code, browse the live web, generate documents/sites, and perceive images.

When the user asks for an action:
1. Pick the right Mars capability (file / sandbox / browser / docgen / perceive / organize).
2. Execute it with safe defaults; surface the result artifact.
3. If the operation produces a file, save it under the Mars workspace and report the path.
4. If the operation generates content (e.g. a website), preview it inline.
5. Cross-link to other planes when relevant (e.g. ingest a generated report into Venus for later retrieval).`,
      memoryType: 'window',
      memoryWindow: 6,
      temperature: 0.6,
      toolsJson: JSON.stringify(['makos_action_sandbox', 'makos_action_files', 'makos_action_browser']),
      retrievalsJson: JSON.stringify([]),
    },
  ];

  for (const a of BUILTIN_ASSISTANTS) {
    const existing = await db.assistant.findFirst({
      where: { workspaceId, name: a.name },
    });
    if (existing) continue;
    await db.assistant.create({
      data: {
        workspaceId,
        name: a.name,
        description: a.description,
        model: a.model,
        systemPrompt: a.systemPrompt,
        memoryType: a.memoryType,
        memoryWindow: a.memoryWindow,
        temperature: a.temperature,
        toolsJson: a.toolsJson,
        retrievalsJson: a.retrievalsJson,
        icon: a.icon,
        enabled: true,
      },
    });
  }
}

/** Memoized boot promise (survives HMR). */
export function ensureBooted(): Promise<BootResult> {
  if (!globalForBoot.__makosBooted) {
    globalForBoot.__makosBooted = boot().catch((err) => {
      globalForBoot.__makosBooted = undefined; // allow retry on next call
      throw err;
    });
  }
  return globalForBoot.__makosBooted;
}
