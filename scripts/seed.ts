/**
 * MAKOS seed script — the Meridian Group company universe + platform knowledge.
 * Run: bun scripts/seed.ts
 * Idempotent: drops and recreates ds_* tables, clears and re-seeds registry rows.
 */
import { db } from '@/lib/db';
import { ingestDemoDatasets, ingestExtendedDatasets, ingestCompanyDatasets } from '@/lib/makos/mercury/connectors';
import { addDoc } from '@/lib/makos/venus/indexer';

const DOCS: { title: string; source: string; content: string }[] = [
  {
    title: 'MAKOS Platform Overview',
    source: 'product.docs',
    content: `MAKOS is the unified AI platform by MARZ. It collapses data analysis, knowledge management, autonomous actions and specialist AI agents into a single operating surface called the Makos Kernel.

The kernel is organized into four planes. Mercury is the data plane: it registers connections to databases and warehouses, materializes CSV and JSON uploads as live tables, generates SQL from natural language, and enforces a strict read-only query guard on every statement. Venus is the knowledge plane: documents are chunked on paragraph boundaries, indexed with term frequencies, and retrieved through a hybrid of BM25, TF-IDF and Reciprocal Rank Fusion, so answers arrive with citations. Mars is the action plane: it fetches and reads web pages, summarizes long text, and generates structured reports on demand. Core is the orchestration plane: it routes every message to the right plane, streams responses, and tracks system health across the mesh.

Above the planes sits the HUMAIN master agent, which turns every plane into a tool it can call autonomously: live web research, SQL over the connected data, knowledge retrieval, report generation, curated memory, planning and subagent delegation. Specialist missions go to ATLAS (the AI Analyst — visualization and dashboards) and NOVA (the AI Scientist — statistics, clustering, regression, forecasting).

Everything is queryable through the HUMAIN console: ask for revenue by division and Mercury writes and runs the SQL; ask what the expense policy says and Venus answers with citations; ask for a quarterly business review and HUMAIN assembles the report with charts from real data.`,
  },
  {
    title: 'Meridian Group — Company Profile',
    source: 'company.registry.profile',
    content: `Meridian Group Holdings is a mid-market technology company operating four divisions: Hardware, Software, Services and Subscriptions. The company is registered in the corporate registry with a complete statutory filing history from 2021 onward (annual accounts, confirmation statements, officer changes, share allotments and charge registrations).

Scale. The workforce is approximately 240 employees across eight departments — Engineering, Product, Sales, Marketing, Support, Finance, People and Operations — headquartered at Aurelia HQ with offices in Novara and a remote-first contingent, plus the Kestrel plant and the Vantage logistics hub.

Financial shape. Full monthly P&L exists for all four divisions across 36 months (2022-2024). Subscriptions is the fastest-growing division (roughly 2.4% month-over-month) and carries the highest gross margin (about 69%); Hardware is the largest by revenue but carries the heaviest COGS (about 61% of revenue). The fourth quarter shows a consistent seasonal uplift of about 16%, and mid-summer dips about 6%.

Operations. The product portfolio spans six product lines (IoT Gateway, Sensor Module, Controller Board, Fleet Router, Edge Kit, Spare Bundle) stocked across three warehouses with supplier lead times from three to forty-two days. Inventory health is tracked against reorder points and safety stock levels. The service desk handles email, phone, portal and chat tickets with priority-based SLAs (P1: 4 hours, P2: 12 hours, P3: 48 hours, P4: 120 hours).

Governance. Expenses are audited against a documented expense policy with category caps; breaches are flagged automatically. A portfolio of twelve named projects is tracked with budget, actuals, burn rate and health. The revenue pipeline covers six industries across four regions with stage-based close probabilities.`,
  },
  {
    title: 'Meridian Group — Expense & Travel Policy',
    source: 'company.policy.expenses',
    content: `This policy governs all expense claims submitted by Meridian Group employees.

Category caps per claim: travel 1,500; meals 120; software 900; training 2,000; equipment 2,400; client entertainment 400. Any claim exceeding its category cap is automatically flagged as a policy breach and routed for elevated review. Claims are approved or rejected by manager-level approvers (M1, M2 or M3); rejected claims return to the submitter with a reason.

Rules. All claims must be submitted within 30 days of the expense date and tied to a cost centre (CC-ENG, CC-GTM, CC-OPS or CC-GA). Client entertainment requires the attendee list in the description. Software purchases above the cap require pre-approval from the IT council. Duplicate detection runs automatically on submission.

Audit. The finance team reviews aggregate breach rates by cost centre monthly. Sustained breach rates above 15% in any cost centre trigger a mandatory review of that centre's budget discipline. The ds_mer_expenses ledger records every claim with its policy flag for this audit.`,
  },
  {
    title: 'Meridian Group — Support & SLA Charter',
    source: 'company.policy.support',
    content: `The Meridian service desk commits to the following first-response and resolution SLAs, measured from ticket creation: P1 critical faults — 4 hours; P2 degraded service — 12 hours; P3 standard requests — 48 hours; P4 cosmetic or informational — 120 hours.

Priority assignment. P1 is reserved for production outages and data integrity risks; P2 covers degraded functionality with a workaround; P3 covers standard how-to, billing and integration requests; P4 covers feature requests and cosmetic hardware notes. Misrouted priorities are corrected by the support lead without resetting the SLA clock.

Quality bar. Customer satisfaction (CSAT) is collected on every resolved ticket on a 1-5 scale; the quarterly target is a 4.2 average. Reopened tickets count against the resolution owner's quality score. The ds_mer_tickets ledger records channel, priority, category, response and resolution hours, SLA flag, CSAT and reopen status for every ticket.

Escalation. Two consecutive SLA misses on P1 tickets in a month trigger an engineering incident review with a written postmortem in the knowledge base.`,
  },
  {
    title: 'Meridian Group — FY2024 Board Review Notes',
    source: 'company.report.board',
    content: `FY2024 board review context for analysis of the Meridian ledgers.

Division performance. Subscriptions delivered the standout year: the growth curve compounds at roughly 2.4% per month and the division approached parity with Services by year end. Hardware remains the revenue anchor but margin pressure from COGS (about 61%) keeps its EBITDA contribution below Software's despite Software's smaller top line. The board has asked for a margin bridge analysis comparing Hardware and Software for the next review.

Workforce. Headcount grew in line with the Subscriptions expansion. Attrition risk concentrates in Support and Sales; the People team's engagement program targets the bottom-quartile engagement scores identified in the workforce ledger.

Operations. The Kestrel plant inventory showed recurring critical stock events in the Edge Kit line during Q2-Q3; the operations lead attributes this to Corvin Metals lead-time variance. The board wants a supplier reliability ranking from the supply data.

Pipeline. The 2024 pipeline closed at a healthy win rate in Manufacturing and Logistics; Public Sector deals trailed expectations and are under review. Recommended focus analyses: division margin bridge, subscription cohort growth, attrition risk model, supplier reliability ranking, and expense discipline by cost centre.`,
  },
  {
    title: 'Data Governance Policy',
    source: 'governance',
    content: `This policy governs all data handled by the MAKOS platform.

Classification. All datasets registered in Mercury must be tagged by sensitivity: public, internal or restricted. The demo and company datasets (sales orders, customers, products, traffic, marketing spend, Meridian ledgers) are classified internal and are safe for demonstration and training purposes.

Query access. The Mercury engine executes read-only statements only. INSERT, UPDATE, DELETE, DROP and other mutating keywords are rejected before execution, and multi-statement payloads are refused. Every executed query is recorded in the query history with its duration and outcome.

Credentials. External connector credentials are stored masked: only a bullet-masked value with the final two characters is retained at rest. Live sync to external clusters activates only when network access to the cluster is enabled.

Knowledge retention. Documents indexed into Venus retain their source attribution. Removal of a document cascades to all of its chunks and term-frequency indexes immediately.

Agent conduct. Agents operate under the same guards as human users: HUMAIN, ATLAS and NOVA can only read data, and every tool invocation is persisted as an auditable step with input, output and duration.`,
  },
];

async function main() {
  console.log('MAKOS seed — starting');

  // 1) Clear operational tables (fresh kernel state).
  await db.taskRun.deleteMany({});
  await db.agentRunStep.deleteMany({});
  await db.agentRun.deleteMany({});
  await db.humainMessage.deleteMany({});
  await db.humainSession.deleteMany({});
  await db.humainMemory.deleteMany({});
  await db.humainSkill.deleteMany({});
  await db.message.deleteMany({});
  await db.conversation.deleteMany({});
  await db.queryHistory.deleteMany({});
  await db.knowledgeChunk.deleteMany({});
  await db.knowledgeDoc.deleteMany({});
  await db.metricSample.deleteMany({});
  console.log('cleared operational tables');

  // 2) Demo datasets (drops + recreates ds_* tables, registers sources).
  const { tables } = await ingestDemoDatasets();
  for (const t of tables) {
    console.log(`  dataset ${t.name}: ${t.rowCount} rows, ${t.columns.length} columns`);
  }

  // 2b) Extended demo datasets (HR / IoT / supply chain).
  const { tables: extraTables } = await ingestExtendedDatasets();
  for (const t of extraTables) {
    console.log(`  dataset ${t.name}: ${t.rowCount} rows, ${t.columns.length} columns`);
  }

  // 2c) The Meridian Group company universe (8 interlinked ledgers).
  const { tables: companyTables } = await ingestCompanyDatasets();
  for (const t of companyTables) {
    console.log(`  company ledger ${t.name}: ${t.rowCount} rows, ${t.columns.length} columns`);
  }

  // 3) Platform + company knowledge base.
  for (const doc of DOCS) {
    const created = await addDoc(doc.title, doc.content, doc.source);
    console.log(`  doc "${created.title}": ${created.chunkCount} chunks`);
  }

  // 4) Verification summary.
  const sources = await db.dataSource.count();
  const docs = await db.knowledgeDoc.count();
  const chunks = await db.knowledgeChunk.count();
  const divisionPnl = await db.$queryRawUnsafe(
    `SELECT division, ROUND(SUM(revenue)/1000000.0, 2) AS revenue_m, ROUND(AVG(1.0*(revenue-cogs)/NULLIF(revenue,0))*100, 1) AS gm_pct
     FROM ds_mer_financials GROUP BY division ORDER BY revenue_m DESC`
  );
  const ticketSla = await db.$queryRawUnsafe(
    `SELECT priority, COUNT(*) AS n, ROUND(AVG(1.0*sla_met)*100, 1) AS sla_pct FROM ds_mer_tickets GROUP BY priority ORDER BY priority`
  );
  const expPolicy = await db.$queryRawUnsafe(
    `SELECT status, COUNT(*) AS n, ROUND(SUM(amount), 0) AS total FROM ds_mer_expenses GROUP BY status ORDER BY total DESC`
  );
  console.log('--- summary ---');
  console.log(`sources: ${sources} (8 company ledgers + demo hubs + external providers registered)`);
  console.log(`knowledge: ${docs} docs / ${chunks} chunks`);
  console.log('company P&L check:', JSON.stringify(divisionPnl, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
  console.log('ticket SLA check:', JSON.stringify(ticketSla, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
  console.log('expense policy check:', JSON.stringify(expPolicy, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
  console.log('MAKOS seed — done');
}

main()
  .then(() => db.$disconnect())
  .catch((err) => {
    console.error('seed failed:', err);
    process.exit(1);
  });
