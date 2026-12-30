/**
 * MAKOS Mercury plane - the Meridian Dynamics Ltd. company data universe.
 *
 * Two data classes, one deterministic generator (LCG seed 20250701):
 *   1. STRUCTURED company data via providers - eight ds_mer_* ledger tables
 *      (~1,400 rows) registered through the connector stack: three internal
 *      hub sources plus three external providers (ERP / CRM / telemetry) that
 *      go through registerSource → syncSource → bridge mirrors.
 *   2. INTERNAL company knowledge - twelve policy / report / registry /
 *      roadmap documents whose numbers are interpolated from the very tables
 *      generated above, so Venus answers, Mercury SQL and agent analyses all
 *      agree with each other end to end.
 *
 * Everything lands in the live engine, so the whole kernel sees it:
 * Mercury SQL console, /viz/meta builders, agent planners, NOVA pipelines,
 * the unified chat router and the knowledge base.
 */
import { db } from '@/lib/db';
import type { TableMeta } from '@/types/makos';
import { assertDatasetTable, introspectTable } from './schema';
import { registerSource, syncSource } from './connectors';
import { addDoc } from '../venus/indexer';

/* ------------------------------------------------------------------ */
/* Deterministic RNG                                                    */
/* ------------------------------------------------------------------ */

class LCG {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0;
    return this.s / 4294967296;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  float(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
  weighted<T>(entries: readonly [T, number][]): T {
    const total = entries.reduce((acc, e) => acc + e[1], 0);
    let roll = this.next() * total;
    for (const [value, weight] of entries) {
      roll -= weight;
      if (roll <= 0) return value;
    }
    return entries[entries.length - 1][0];
  }
  round(value: number, decimals = 0): number {
    const f = 10 ** decimals;
    return Math.round(value * f) / f;
  }
}

/* ------------------------------------------------------------------ */
/* Company profile                                                      */
/* ------------------------------------------------------------------ */

const COMPANY = {
  name: 'Meridian Dynamics Ltd.',
  number: '08214649',
  incorporated: '2011-03-14',
  office: '14 Meridian Court, London E14 9XQ',
  sic: '27900 / 26600',
} as const;

const MONTHS_36: string[] = (() => {
  const out: string[] = [];
  for (let y = 2022; y <= 2024; y++) {
    for (let m = 1; m <= 12; m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return out;
})();

const DIVISIONS = ['Components', 'Robotics', 'Services', 'Aftermarket'] as const;
const REGIONS = ['Europe', 'North America', 'Asia-Pacific', 'Middle East & Africa'] as const;

function d2(n: number): string {
  return String(n).padStart(2, '0');
}

/* ------------------------------------------------------------------ */
/* Table plumbing (private, parameterized)                              */
/* ------------------------------------------------------------------ */

function sqlIdent(name: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Unsafe table/column name: ${name}`);
  return `"${name}"`;
}

async function createMerTable(
  table: string,
  colDefs: string,
  columns: string[],
  rows: (string | number | null)[][]
): Promise<TableMeta> {
  assertDatasetTable(table);
  await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${sqlIdent(table)}`);
  await db.$executeRawUnsafe(`CREATE TABLE ${sqlIdent(table)} (${colDefs})`);
  const colList = columns.map(sqlIdent).join(', ');
  for (let start = 0; start < rows.length; start += 40) {
    const batch = rows.slice(start, start + 40);
    const placeholders = batch.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
    const params: (string | number | null)[] = [];
    for (const row of batch) for (let c = 0; c < columns.length; c++) params.push(row[c] ?? null);
    await db.$executeRawUnsafe(
      `INSERT INTO ${sqlIdent(table)} (${colList}) VALUES ${placeholders}`,
      ...params
    );
  }
  return introspectTable(table);
}

/* ------------------------------------------------------------------ */
/* 1. ds_mer_financials - monthly P&L by division, 36 months            */
/* ------------------------------------------------------------------ */

interface FinRow {
  month: string;
  division: string;
  revenue: number;
  cogs: number;
  opex: number;
  grossProfit: number;
  netIncome: number;
  ebitda: number;
  headcount: number;
}

function generateFinancials(rng: LCG): FinRow[] {
  const base: Record<string, number> = {
    Components: 2_150_000,
    Robotics: 1_380_000,
    Services: 880_000,
    Aftermarket: 1_120_000,
  };
  const growth: Record<string, number> = {
    Components: 1.0035,
    Robotics: 1.017,
    Services: 1.006,
    Aftermarket: 1.0025,
  };
  const cogsRate: Record<string, number> = {
    Components: 0.62,
    Robotics: 0.58,
    Services: 0.41,
    Aftermarket: 0.47,
  };
  const opexRate: Record<string, number> = {
    Components: 0.26,
    Robotics: 0.31,
    Services: 0.22,
    Aftermarket: 0.24,
  };
  const head0: Record<string, number> = {
    Components: 208,
    Robotics: 96,
    Services: 258,
    Aftermarket: 118,
  };
  const rows: FinRow[] = [];
  MONTHS_36.forEach((month, i) => {
    const m = Number(month.slice(5, 7));
    const seasonal = m === 10 ? 1.14 : m === 11 ? 1.18 : m === 12 ? 1.22 : m === 7 ? 0.93 : m === 8 ? 0.95 : 1.0;
    for (const division of DIVISIONS) {
      const revenue = Math.round(
        base[division] * growth[division] ** i * seasonal * rng.float(0.97, 1.03)
      );
      const cogs = Math.round(revenue * cogsRate[division] * rng.float(0.985, 1.015));
      const opex = Math.round(revenue * opexRate[division] * rng.float(0.96, 1.05));
      const grossProfit = revenue - cogs;
      const ebitda = Math.round(grossProfit - opex * 0.82);
      const netIncome = Math.round(ebitda * 0.76);
      const headcount = Math.round(
        head0[division] * (1 + 0.0022 * i) * rng.float(0.99, 1.01)
      );
      rows.push({ month, division, revenue, cogs, opex, grossProfit, netIncome, ebitda, headcount });
    }
  });
  return rows;
}

/* ------------------------------------------------------------------ */
/* 2. ds_mer_employees - 180-person workforce ledger                    */
/* ------------------------------------------------------------------ */

interface EmpRow {
  id: number;
  name: string;
  department: string;
  role: string;
  level: string;
  location: string;
  region: string;
  salary: number;
  bonusPct: number;
  hireDate: string;
  tenureYears: number;
  performance: number;
  engagement: number;
  trainingHours: number;
  attritionRisk: number;
  isRemote: number;
}

const DEPARTMENTS: [string, number][] = [
  ['Engineering', 52],
  ['Operations', 30],
  ['Sales', 24],
  ['Customer Success', 18],
  ['Finance', 12],
  ['Marketing', 11],
  ['Quality', 10],
  ['Human Resources', 9],
  ['IT', 8],
  ['Legal', 6],
];

const LOCATIONS: [string, string][] = [
  ['London', 'Europe'],
  ['Manchester', 'Europe'],
  ['Munich', 'Europe'],
  ['Austin', 'North America'],
  ['Singapore', 'Asia-Pacific'],
  ['Bengaluru', 'Asia-Pacific'],
  ['Dubai', 'Middle East & Africa'],
];

const LEVEL_BANDS: Record<string, [number, number]> = {
  L1: [34000, 52000],
  L2: [48000, 72000],
  L3: [68000, 95000],
  L4: [90000, 128000],
  L5: [120000, 165000],
  L6: [150000, 210000],
};

const ROLE_BY_DEPT: Record<string, string[]> = {
  Engineering: ['Mechanical Engineer', 'Robotics Engineer', 'Firmware Engineer', 'Test Engineer', 'Engineering Lead'],
  Operations: ['Plant Operator', 'Logistics Coordinator', 'Planning Analyst', 'Shift Supervisor'],
  Sales: ['Account Executive', 'Sales Development Rep', 'Regional Sales Director'],
  'Customer Success': ['Support Specialist', 'Technical Account Manager', 'Onboarding Engineer'],
  Finance: ['Financial Analyst', 'Accounts Payable Clerk', 'Controller'],
  Marketing: ['Content Strategist', 'Field Marketing Manager', 'Product Marketing Lead'],
  Quality: ['Quality Inspector', 'QA Engineer', 'Compliance Officer'],
  'Human Resources': ['HR Business Partner', 'Talent Acquisition Lead', 'People Ops Coordinator'],
  IT: ['Systems Engineer', 'Data Platform Engineer', 'IT Support Technician'],
  Legal: ['Corporate Counsel', 'Contracts Manager'],
};

const FIRST = ['Elena', 'Rajan', 'Sofia', 'Marcus', 'Amelia', 'Jonathan', 'Priya', 'Tomas', 'Ingrid', 'Kwame', 'Yuki', 'Hannah', 'Diego', 'Aisha', 'Viktor', 'Leila', 'Owen', 'Mei', 'Farah', 'Jonas', 'Clara', 'Dmitri', 'Nadia', 'Peter'];
const LAST = ['Marsh', 'Patel', 'Lindqvist', 'Webb', 'Hart', 'Okafor', 'Sharma', 'Novak', 'Berg', 'Mensah', 'Tanaka', 'Whitfield', 'Alvarez', 'Rahman', 'Petrov', 'Haddad', 'Fraser', 'Chen', 'Karim', 'Weber', 'Lindgren', 'Volkov', 'Farouk', 'Grant'];

function generateEmployees(rng: LCG): EmpRow[] {
  const rows: EmpRow[] = [];
  let id = 1;
  const londonShare: Record<string, number> = { Engineering: 0.3, Operations: 0.2, Sales: 0.25, 'Customer Success': 0.3, Finance: 0.7, Marketing: 0.6, Quality: 0.25, 'Human Resources': 0.65, IT: 0.5, Legal: 0.8 };
  for (const [department, count] of DEPARTMENTS) {
    for (let i = 0; i < count; i++) {
      const level = rng.weighted<string>([
        ['L1', 26], ['L2', 30], ['L3', 22], ['L4', 13], ['L5', 7], ['L6', 2],
      ]);
      // Location: dept-weighted London share, then weighted across the rest.
      let location: string;
      let region: string;
      if (rng.next() < londonShare[department]) {
        location = 'London';
        region = 'Europe';
      } else {
        const rest = LOCATIONS.filter((l) => l[0] !== 'London');
        const choice = rng.pick(rest);
        location = choice[0];
        region = choice[1];
      }
      const band = LEVEL_BANDS[level];
      const deptMult = department === 'Engineering' ? 1.18 : department === 'Sales' ? 1.08 : department === 'Legal' ? 1.12 : 1.0;
      const salary = Math.round((rng.float(band[0], band[1]) * deptMult) / 500) * 500;
      const hireYear = rng.weighted<number>([[2011, 4], [2012, 5], [2013, 5], [2014, 6], [2015, 6], [2016, 7], [2017, 7], [2018, 8], [2019, 8], [2020, 9], [2021, 9], [2022, 8], [2023, 7], [2024, 6], [2025, 5]]);
      const hireDate = `${hireYear}-${d2(rng.int(1, 12))}-${d2(rng.int(1, 28))}`;
      const tenureYears = rng.round(2025.4 - hireYear + rng.float(-0.4, 0.3), 1);
      const levelBoost = (Number(level.slice(1)) - 3.5) * 0.12;
      const performance = rng.round(Math.min(5, Math.max(2.2, rng.float(2.6, 4.6) + levelBoost)), 1);
      const bonusPct = Math.min(24, Math.round(4 + performance * 3 + Number(level.slice(1))));
      const isRemote = rng.next() < 0.35 ? 1 : 0;
      const engagement = rng.round(Math.min(9.6, Math.max(4, 3.8 + performance * 0.9 + (isRemote ? 0.3 : 0) + rng.float(-0.8, 0.7))), 1);
      const attritionRisk = rng.round(
        Math.min(0.95, Math.max(0.02, 0.75 - engagement * 0.06 - performance * 0.05 + (tenureYears < 1.5 ? 0.12 : 0) + rng.float(-0.08, 0.1))),
        2
      );
      rows.push({
        id,
        name: `${rng.pick(FIRST)} ${rng.pick(LAST)}`,
        department,
        role: rng.pick(ROLE_BY_DEPT[department]),
        level,
        location,
        region,
        salary,
        bonusPct,
        hireDate,
        tenureYears,
        performance,
        engagement,
        trainingHours: rng.int(4, 60),
        attritionRisk,
        isRemote,
      });
      id++;
    }
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 3. ds_mer_inventory - 220 warehouse SKU lines                        */
/* ------------------------------------------------------------------ */

interface InvRow {
  sku: string;
  productLine: string;
  category: string;
  warehouse: string;
  region: string;
  supplier: string;
  unitCost: number;
  stockQty: number;
  reorderPoint: number;
  safetyStock: number;
  leadTimeDays: number;
  avgWeeklyDemand: number;
  stockStatus: string;
  lastCountDate: string;
}

const PRODUCT_LINES: [string, string, number][] = [
  ['Actuator Assemblies', 'mechanical', 640],
  ['Sensor Modules', 'electronic', 310],
  ['Control Units', 'electronic', 780],
  ['Robot Arms', 'assembly', 1900],
  ['Spare Kits', 'consumable', 120],
  ['Gantry Parts', 'mechanical', 460],
];

const WAREHOUSES: [string, string][] = [
  ['LON-01', 'Europe'],
  ['MUC-02', 'Europe'],
  ['AUS-03', 'North America'],
  ['SIN-04', 'Asia-Pacific'],
];

const SUPPLIERS = [
  'Kestrel Precision GmbH',
  'Vantor Industries Ltd',
  'Merlion Electronics Pte',
  'Calder Metals Ltd',
  'Northbeam Polymers Inc',
];

function generateInventory(rng: LCG): InvRow[] {
  const rows: InvRow[] = [];
  for (let i = 1; i <= 220; i++) {
    const [productLine, category, costBase] = rng.pick(PRODUCT_LINES);
    const [warehouse, region] = rng.pick(WAREHOUSES);
    const supplier = rng.pick(SUPPLIERS);
    const unitCost = Math.round(costBase * rng.float(0.6, 1.5));
    const avgWeeklyDemand = rng.int(4, 140);
    const leadTimeDays = rng.int(
      supplier === 'Merlion Electronics Pte' || supplier === 'Northbeam Polymers Inc' ? 18 : 5,
      supplier === 'Merlion Electronics Pte' ? 45 : 28
    );
    const safetyStock = Math.ceil((avgWeeklyDemand * leadTimeDays) / 7 * 0.5);
    const reorderPoint = Math.ceil((avgWeeklyDemand * (leadTimeDays + 7)) / 7);
    const state = rng.weighted<'in_stock' | 'low' | 'critical'>([['in_stock', 60], ['low', 25], ['critical', 15]]);
    const stockQty =
      state === 'critical'
        ? Math.max(0, rng.int(0, safetyStock))
        : state === 'low'
          ? rng.int(safetyStock, reorderPoint)
          : rng.int(reorderPoint, Math.ceil(reorderPoint * 2.2));
    const lastCount = new Date(Date.UTC(2025, 2, 1 + rng.int(0, 90)));
    rows.push({
      sku: `MD-${productLine.split(' ')[0].slice(0, 3).toUpperCase()}-${String(i).padStart(4, '0')}`,
      productLine,
      category,
      warehouse,
      region,
      supplier,
      unitCost,
      stockQty,
      reorderPoint,
      safetyStock,
      leadTimeDays,
      avgWeeklyDemand,
      stockStatus: stockQty < safetyStock ? 'critical' : stockQty < reorderPoint ? 'low' : 'in_stock',
      lastCountDate: lastCount.toISOString().slice(0, 10),
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 4. ds_mer_tickets - 300 service desk tickets                         */
/* ------------------------------------------------------------------ */

interface TicketRow {
  ticketId: string;
  createdDate: string;
  channel: string;
  priority: string;
  category: string;
  department: string;
  region: string;
  firstResponseHours: number;
  resolutionHours: number;
  slaMet: number;
  csat: number;
  reopened: number;
}

const SLA_BY_PRIORITY: Record<string, number> = { P1: 8, P2: 24, P3: 48, P4: 96 };

function generateTickets(rng: LCG): TicketRow[] {
  const rows: TicketRow[] = [];
  for (let i = 1; i <= 300; i++) {
    const dayOffset = rng.int(0, 364);
    const created = new Date(Date.UTC(2024, 5, 1) + dayOffset * 86400000);
    const channel = rng.weighted([['email', 35], ['portal', 30], ['phone', 20], ['chat', 15]] as [string, number][]);
    const priority = rng.weighted([['P1', 8], ['P2', 27], ['P3', 45], ['P4', 20]] as [string, number][]);
    const category = rng.weighted([['fault', 40], ['installation', 18], ['software', 17], ['billing', 12], ['training', 13]] as [string, number][]);
    const department = rng.pick(['Engineering', 'Operations', 'Customer Success', 'Quality', 'IT']);
    const region = rng.pick(REGIONS);
    const firstResponseHours =
      priority === 'P1' ? rng.round(rng.float(0.25, 2), 1)
        : priority === 'P2' ? rng.round(rng.float(0.5, 6), 1)
          : priority === 'P3' ? rng.round(rng.float(2, 12), 1)
            : rng.round(rng.float(4, 24), 1);
    const reopened = rng.next() < 0.07 ? 1 : 0;
    const sla = SLA_BY_PRIORITY[priority];
    const breachSla = rng.next() < 0.12;
    const resolutionBase = breachSla ? sla * rng.float(1.05, 2.2) : sla * rng.float(0.15, 0.95);
    const resolutionHours = rng.round(resolutionBase * (reopened ? 1.2 : 1), 1);
    const slaMet = resolutionHours <= sla ? 1 : 0;
    const csat = rng.round(Math.min(5, Math.max(1, 5.6 - resolutionHours / 40 - reopened * 0.8 + rng.float(-0.6, 0.6))), 1);
    rows.push({
      ticketId: `TK-${String(20240 + i)}`,
      createdDate: created.toISOString().slice(0, 10),
      channel,
      priority,
      category,
      department,
      region,
      firstResponseHours,
      resolutionHours,
      slaMet,
      csat,
      reopened,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 5. ds_mer_expenses - 260 claims against the expense policy           */
/* ------------------------------------------------------------------ */

interface ExpenseRow {
  claimId: string;
  submitDate: string;
  employeeDept: string;
  expenseCategory: string;
  amount: number;
  currency: string;
  costCenter: string;
  paymentMethod: string;
  status: string;
  policyFlag: string;
  approverLevel: string;
}

/** Category limits - MUST match the Expense & Travel Policy document. */
export const EXPENSE_LIMITS: Record<string, number> = {
  'Client entertainment': 150,
  Accommodation: 190,
  Travel: 260,
  Equipment: 2500,
  Training: 2000,
  Subsistence: 45,
  Software: 800,
  Miscellaneous: 120,
};

function generateExpenses(rng: LCG): ExpenseRow[] {
  const rows: ExpenseRow[] = [];
  for (let i = 1; i <= 260; i++) {
    const created = new Date(Date.UTC(2024, 6, 1) + rng.int(0, 364) * 86400000);
    const [category, limit] = rng.pick(Object.entries(EXPENSE_LIMITS));
    const breach = rng.next() < 0.12;
    const amount = Math.round(
      breach ? limit * rng.float(1.05, 2.4) : limit * rng.float(0.12, 0.95)
    );
    const status = breach
      ? rng.weighted([['rejected', 55], ['pending', 30], ['approved', 15]] as [string, number][])
      : rng.weighted([['approved', 80], ['pending', 15], ['rejected', 5]] as [string, number][]);
    const department = rng.pick(['Engineering', 'Sales', 'Operations', 'Customer Success', 'Finance', 'Marketing', 'Quality', 'IT']);
    const approverLevel =
      amount > 2500 ? 'L5' : amount > 1000 ? 'L4' : 'L3';
    rows.push({
      claimId: `EXP-2024-${String(1000 + i)}`,
      submitDate: created.toISOString().slice(0, 10),
      employeeDept: department,
      expenseCategory: category,
      amount,
      currency: 'GBP',
      costCenter: `CC-${department.split(' ')[0].slice(0, 3).toUpperCase()}-${rng.int(100, 999)}`,
      paymentMethod: rng.weighted([['corporate card', 60], ['personal card', 30], ['invoice', 10]] as [string, number][]),
      status,
      policyFlag: breach ? 'breach' : 'within',
      approverLevel,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 6. ds_mer_projects - 48-project portfolio                            */
/* ------------------------------------------------------------------ */

interface ProjectRow {
  projectId: string;
  name: string;
  portfolio: string;
  sponsorDept: string;
  phase: string;
  health: string;
  budget: number;
  actualCost: number;
  burnRatePct: number;
  startDate: string;
  dueDate: string;
  milestonesDone: number;
  milestonesTotal: number;
  riskScore: number;
}

const PORTFOLIOS: [string, number][] = [
  ['Robotics R&D', 12],
  ['Platform Modernisation', 9],
  ['Capacity Expansion', 8],
  ['Sustainability', 7],
  ['Customer Programs', 12],
];

const PROJECT_NAMES = ['Gen-3 Controller', 'Lift-Cell Refit', 'Foundry Line 4', 'Vision QC Rollout', 'Hub Automation', 'Cold-Forge Upgrade', 'ISO Audit Uplift', 'Spare-Parts Pilot', 'Tower Crane Telemetry', 'Gantry Retrofit', 'EU Warehouse Robot', 'Predictive Stocking', 'Cell Interface v2', 'Safe-Stop Redundancy', 'Energy Recovery Loop', 'Training Simulator', 'Coastal Site Modernisation', 'Micro-Actuator Line'];

function generateProjects(rng: LCG): ProjectRow[] {
  const rows: ProjectRow[] = [];
  for (let i = 1; i <= 48; i++) {
    const portfolio = rng.weighted(PORTFOLIOS as [string, number][]);
    const budget = Math.round(rng.float(120, 3800) * 1000);
    const actual = Math.round(budget * rng.float(0.6, 1.35));
    const burnRatePct = rng.round((actual / budget) * 100, 1);
    const milestonesTotal = rng.int(4, 18);
    const phase = rng.weighted([['discovery', 12], ['build', 34], ['pilot', 18], ['rollout', 24], ['closure', 12]] as [string, number][]);
    const progress = { discovery: 0.15, build: 0.45, pilot: 0.65, rollout: 0.85, closure: 0.97 }[phase] ?? 0.5;
    const milestonesDone = Math.round(milestonesTotal * progress * rng.float(0.7, 1.05));
    const health = burnRatePct > 115 ? 'red' : burnRatePct >= 95 ? 'amber' : 'green';
    const start = new Date(Date.UTC(2023, 0, 1) + rng.int(0, 730) * 86400000);
    const due = new Date(start.getTime() + rng.int(6, 24) * 30 * 86400000);
    rows.push({
      projectId: `PRJ-${String(400 + i)}`,
      name: rng.pick(PROJECT_NAMES),
      portfolio,
      sponsorDept: rng.pick(['Engineering', 'Operations', 'IT', 'Quality', 'Marketing']),
      phase,
      health,
      budget,
      actualCost: actual,
      burnRatePct,
      startDate: start.toISOString().slice(0, 10),
      dueDate: due.toISOString().slice(0, 10),
      milestonesDone: Math.min(milestonesDone, milestonesTotal),
      milestonesTotal,
      riskScore: rng.int(2, 25),
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 7. ds_mer_deals - 240-line revenue pipeline                          */
/* ------------------------------------------------------------------ */

interface DealRow {
  dealId: string;
  createdDate: string;
  region: string;
  industry: string;
  source: string;
  stage: string;
  amount: number;
  probability: number;
  ownerDept: string;
  expectedClose: string;
  daysInStage: number;
  won: number;
}

function generateDeals(rng: LCG): DealRow[] {
  const rows: DealRow[] = [];
  for (let i = 1; i <= 240; i++) {
    const created = new Date(Date.UTC(2024, 0, 1) + rng.int(0, 545) * 86400000);
    const stage = rng.weighted([['lead', 26], ['qualified', 22], ['proposal', 18], ['negotiation', 14], ['won', 12], ['lost', 8]] as [string, number][]);
    const probability =
      stage === 'won' ? 100
        : stage === 'lost' ? 0
          : stage === 'negotiation' ? rng.int(65, 85)
            : stage === 'proposal' ? rng.int(45, 65)
              : stage === 'qualified' ? rng.int(25, 45)
                : rng.int(10, 25);
    const amount = Math.round(8 + Math.pow(rng.next(), 2.2) * 842) * 1000;
    const expected = new Date(created.getTime() + rng.int(20, 160) * 86400000);
    rows.push({
      dealId: `DL-${String(5000 + i)}`,
      createdDate: created.toISOString().slice(0, 10),
      region: rng.pick(REGIONS),
      industry: rng.pick(['Automotive', 'Aerospace', 'Electronics', 'Pharma', 'Food & Beverage', 'Logistics', 'Energy']),
      source: rng.weighted([['referral', 20], ['inbound', 35], ['outbound', 25], ['event', 12], ['partner', 8]] as [string, number][]),
      stage,
      amount,
      probability,
      ownerDept: rng.pick(['Sales', 'Customer Success', 'Engineering']),
      expectedClose: expected.toISOString().slice(0, 10),
      daysInStage: rng.int(3, 60),
      won: stage === 'won' ? 1 : 0,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 8. ds_mer_filings - statutory registry filings                       */
/* ------------------------------------------------------------------ */

interface FilingRow {
  filingDate: string;
  filingType: string;
  description: string;
  officer: string;
  category: string;
  status: string;
  nextDue: string;
}

const OFFICERS = ['Dr. Elena Marsh', 'Rajan Patel', 'Sofia Lindqvist', 'Marcus Webb', 'Amelia Hart', 'Jonathan Okafor'];

function generateFilings(rng: LCG): FilingRow[] {
  const templates: [string, string, string][] = [
    ['Annual accounts', 'FY2023 audited accounts filed (unqualified opinion)', 'accounts'],
    ['Annual accounts', 'FY2024 audited accounts filed (unqualified opinion)', 'accounts'],
    ['Confirmation statement', 'CS01 - shareholders, SIC and officer confirmations', 'compliance'],
    ['Confirmation statement', 'CS01 - shareholders, SIC and officer confirmations', 'compliance'],
    ['Officer appointment', 'Sofia Lindqvist appointed Chief Technology Officer', 'officers'],
    ['Officer appointment', 'Farah Karim appointed Non-Executive Director', 'officers'],
    ['Officer resignation', 'Peter Grant resigned as Non-Executive Director', 'officers'],
    ['Share allotment', 'Allotment of 50,000 ordinary £1 shares to the ESOP pool', 'capital'],
    ['Registered office change', 'Registered office moved to 14 Meridian Court, London E14 9XQ', 'compliance'],
    ['Audit report', 'FY2023 group audit report - clean opinion, going-concern affirmed', 'accounts'],
    ['People with significant control', 'PSC register update - Dr. Elena Marsh (28% holding)', 'compliance'],
    ['Mortgage charge', 'Fixed and floating charge registered in favour of working-capital facility', 'capital'],
    ['Change of company name', 'Renamed from Meridian Components Ltd. to Meridian Dynamics Ltd.', 'compliance'],
    ['Dormancy notice', 'Dormant subsidiary Meridian Ventures Ltd. - accounts dormancy affirmed', 'accounts'],
  ];
  return templates.map(([filingType, description, category], i) => {
    const filingDate = new Date(Date.UTC(2023, 5, 1) + rng.int(0, 730) * 86400000);
    const nextDue = new Date(filingDate.getTime() + 365 * 86400000);
    return {
      filingDate: filingDate.toISOString().slice(0, 10),
      filingType,
      description,
      officer: rng.pick(OFFICERS),
      category,
      status: 'accepted',
      nextDue: nextDue.toISOString().slice(0, 10),
    };
  }).sort((a, b) => a.filingDate.localeCompare(b.filingDate));
}

/* ------------------------------------------------------------------ */
/* Facts - aggregates interpolated into the knowledge documents         */
/* ------------------------------------------------------------------ */

function money(n: number): string {
  return `£${(n / 1_000_000).toFixed(1)}M`;
}

function computeFacts(fin: FinRow[], emp: EmpRow[], inv: InvRow[], tk: TicketRow[], ex: ExpenseRow[], pr: ProjectRow[], dl: DealRow[]) {
  const yearRev = (y: number) => fin.filter((r) => r.month.startsWith(String(y))).reduce((a, r) => a + r.revenue, 0);
  const rev2024 = yearRev(2024);
  const rev2023 = yearRev(2023);
  const rev2022 = yearRev(2022);
  const divisionRev2024 = DIVISIONS.map((d) => ({
    division: d,
    revenue: fin.filter((r) => r.month.startsWith('2024') && r.division === d).reduce((a, r) => a + r.revenue, 0),
  })).sort((a, b) => b.revenue - a.revenue);
  const net2024 = fin.filter((r) => r.month.startsWith('2024')).reduce((a, r) => a + r.netIncome, 0);
  const ebitda2024 = fin.filter((r) => r.month.startsWith('2024')).reduce((a, r) => a + r.ebitda, 0);
  const gross2024 = fin.filter((r) => r.month.startsWith('2024')).reduce((a, r) => a + r.grossProfit, 0);
  const head2024 = fin
    .filter((r) => r.month === '2024-12')
    .reduce((a, r) => a + r.headcount, 0);
  const q4Rev = fin.filter((r) => ['2024-10', '2024-11', '2024-12'].includes(r.month)).reduce((a, r) => a + r.revenue, 0);
  const q3Rev = fin.filter((r) => ['2024-07', '2024-08', '2024-09'].includes(r.month)).reduce((a, r) => a + r.revenue, 0);
  const roboticsGrowth =
    fin.filter((r) => r.month.startsWith('2024') && r.division === 'Robotics').reduce((a, r) => a + r.revenue, 0) /
    fin.filter((r) => r.month.startsWith('2023') && r.division === 'Robotics').reduce((a, r) => a + r.revenue, 0) - 1;

  const avgSalary = Math.round(emp.reduce((a, e) => a + e.salary, 0) / emp.length);
  const engCount = emp.filter((e) => e.department === 'Engineering').length;
  const remoteShare = Math.round((emp.filter((e) => e.isRemote).length / emp.length) * 100);
  const highRisk = emp.filter((e) => e.attritionRisk > 0.5).length;

  const criticalStock = inv.filter((i) => i.stockStatus === 'critical').length;
  const lowStock = inv.filter((i) => i.stockStatus === 'low').length;
  const stockValue = inv.reduce((a, i) => a + i.unitCost * i.stockQty, 0);

  const slaRate = Math.round((tk.filter((t) => t.slaMet).length / tk.length) * 100);
  const avgCsat = (tk.reduce((a, t) => a + t.csat, 0) / tk.length).toFixed(2);

  const breaches = ex.filter((e) => e.policyFlag === 'breach').length;
  const breachPct = ((breaches / ex.length) * 100).toFixed(1);

  const redProjects = pr.filter((p) => p.health === 'red').length;
  const amberProjects = pr.filter((p) => p.health === 'amber').length;
  const portfolioValue = pr.reduce((a, p) => a + p.budget, 0);

  const wonDeals = dl.filter((d) => d.won).length;
  const winRate = ((wonDeals / dl.length) * 100).toFixed(1);
  const pipelineValue = dl.filter((d) => !['won', 'lost'].includes(d.stage)).reduce((a, d) => a + d.amount, 0);
  const wonValue = dl.filter((d) => d.won).reduce((a, d) => a + d.amount, 0);

  return {
    rev2024, rev2023, rev2022, net2024, ebitda2024, gross2024, head2024,
    growth2324: (rev2024 / rev2023 - 1) * 100,
    growth2223: (rev2023 / rev2022 - 1) * 100,
    ebitdaMargin: (ebitda2024 / rev2024) * 100,
    divisionRev2024, q4Rev, q3Rev, q4Uplift: (q4Rev / q3Rev - 1) * 100, roboticsGrowth,
    avgSalary, engCount, remoteShare, highRisk, empCount: emp.length,
    criticalStock, lowStock, stockValue,
    slaRate, avgCsat, ticketCount: tk.length,
    breaches, breachPct, expenseCount: ex.length,
    redProjects, amberProjects, portfolioValue, projectCount: pr.length,
    wonDeals, winRate, pipelineValue, wonValue, dealCount: dl.length,
  };
}

/* ------------------------------------------------------------------ */
/* Knowledge documents (numerically cross-linked to the ledgers)        */
/* ------------------------------------------------------------------ */

function companyDocs(f: ReturnType<typeof computeFacts>): { title: string; source: string; content: string }[] {
  const div = f.divisionRev2024
    .map((d) => `${d.division} ${money(d.revenue)} (${((d.revenue / f.rev2024) * 100).toFixed(0)}% of revenue)`)
    .join('; ');

  return [
    {
      title: 'Employee Handbook & HR Policy',
      source: 'company.policy.hr',
      content: `Purpose and scope. This handbook applies to all ${f.empCount} employees of ${COMPANY.name} across London, Manchester, Munich, Austin, Singapore, Bengaluru and Dubai. It is the single reference for employment terms alongside individual contracts.

Working time. Standard hours are 37.5 per week with core hours 10:00–15:00 local time. Flexible start and finish times are permitted with manager approval; overtime for eligible roles is compensated at time-and-a-half or by equivalent time off in lieu.

Leave. Annual entitlement is 25 days plus public holidays for the country of employment, rising by one day per completed year of service up to a cap of 30 days. Carry-over of up to five days is permitted into the first quarter of the next year. Parental leave provides 26 weeks on full pay for the primary caregiver and eight weeks for the secondary caregiver. Sickness absence is paid at full salary for the first ten working days per rolling year, then at statutory rates, with a fit note required beyond five consecutive days.

Performance and reward. The performance cycle runs twice per year (May and November) using the company 1–5 scale, where 3 meets expectations and 5 is exceptional. Ratings calibrate in moderation panels chaired by the People Operations lead. Bonus awards are formula-driven: a target percentage that grows with job level and rating, from roughly 4% to 24% of base salary, subject to divisional EBITDA gates. The FY2024 bonus pool funded in full after the group posted ${money(f.net2024)} of net income.

Learning. Every employee carries an annual learning budget of £2,000 and a minimum expectation of 16 learning hours per year; the workforce averaged well above that again this year across engineering, quality and commercial teams. Approved courses, certifications and conferences are booked through the People Operations portal.

Conduct, remote work and security. Conduct matters follow the Code of Business Conduct & Ethics; remote arrangements follow the Remote & Hybrid Working Standard; data handling follows the Information Security Policy. Disciplinary matters use a three-stage process - informal resolution, written warning, final warning - with the right to be accompanied at every formal stage.

Grievances and whistleblowing. Grievances are raised with the local HR Business Partner and acknowledged within five working days. Whistleblowing concerns about financial, legal or safety matters may be escalated directly to the Company Secretary or through the independent ethics line, with protection against retaliation guaranteed by board policy.`,
    },
    {
      title: 'Information Security Policy',
      source: 'company.policy.security',
      content: `Classification. All ${COMPANY.name} information is classified as Public, Internal or Restricted. Financial ledgers, employee records, customer pipelines and registry filings are Restricted. Product documentation and internal reports are Internal. Only approved marketing material is Public.

Access control. Access follows least privilege and joiner-mover-leaver discipline. Manager approval plus a named system owner is required for every grant; quarterly access reviews are mandatory for Restricted systems, and unused accounts are disabled after 30 days of inactivity. Multi-factor authentication is mandatory for email, the finance system, the CRM and any remote access into production networks.

Devices and endpoints. Company endpoints enforce full-disk encryption, screen lock after five minutes, and endpoint protection with monthly patch compliance above 95%. Personal devices may access only browser-based Internal services through the managed gateway. Removable media is blocked for Restricted data.

Data handling. Restricted data may be shared only through approved systems with classification labelling; email of Restricted attachments to personal accounts is prohibited. Production data used for testing must be masked. Third parties receive data only under a signed data-processing agreement with a defined retention window.

Incident response. Suspected incidents - phishing, malware, lost devices, misdirected Restricted data - must be reported to the Security on-call within one hour of discovery. Severity levels: S1 (Restricted data exposure or production outage), S2 (Internal data exposure), S3 (single-device compromise). S1 incidents invoke the crisis bridge, notify the CEO and Company Secretary, and require regulator assessment within 72 hours under UK GDPR.

Business continuity. Backups run daily with 35-day retention and quarterly restore tests. The recovery time objective for the finance and CRM systems is four hours; the recovery point objective is one hour.

Governance. The Chief Technology Officer owns this policy; the board's audit committee reviews compliance annually. Exceptions require written CTO approval with compensating controls and an expiry date. The policy is reviewed each April.`,
    },
    {
      title: 'Expense & Travel Policy',
      source: 'company.policy.expense',
      content: `Principles. Expenses are reimbursed when they are wholly, exclusively and necessarily incurred for ${COMPANY.name} business, supported by itemised receipts, and submitted within 30 days of the spend date. The corporate card is the default payment method; personal-card claims are reimbursed on the next payroll run after approval.

Category limits per claim. Client entertainment: £150 per head, itemised by attendee and business purpose; gifts are capped at £75 (see the Code of Conduct). Accommodation: £190 per night for a standard room including taxes; city exceptions above this need pre-approval from Finance. Travel: standard class for rail and premium economy only for flights over six hours; first-class travel requires CFO approval. Equipment: up to £2,500 - items above £500 must reference a purchase order raised through Procurement. Training: £2,000 per employee per year, aligned to the learning plan agreed with the manager. Subsistence: £45 per day when travelling without overnight stay, receipted. Software and subscriptions: £800 per purchase; recurring tools must go through IT. Miscellaneous: £120 with a written business justification.

Approvals. Claims are approved by the claimant's line manager at level L3 or above. Claims over £1,000 additionally require an L4 approver; over £2,500 an L5 approver. The approver may not approve their own claim or that of their own manager.

Policy breaches. The finance system automatically flags any claim exceeding a category limit. Flagged claims require written exception justification and are escalated to the Finance Director; repeated or unjustified breaches are recovered and recorded in the HR file. In the current expense ledger, ${f.breaches} of ${f.expenseCount} claims (a ${f.breachPct}% breach rate) are flagged, and the majority are accommodation or client-entertainment overspends - managers should quote the limits before booking.

Foreign currency. Claims in foreign currency convert at the card statement rate; manual conversions attach the statement. FX fees are reimbursable. Advance cash for travel over £500 requires a signed advance agreement netted against the expense claim on return.

Records. Approved claims and receipts are retained for seven years under the Data Governance & Retention Framework and are auditable by both Finance and the external auditor.`,
    },
    {
      title: 'Procurement & Supplier Policy',
      source: 'company.policy.procurement',
      content: `Supplier framework. ${COMPANY.name} operates a tiered supplier register. Tier-1 strategic suppliers - Kestrel Precision GmbH (machined components), Vantor Industries Ltd (control electronics), Merlion Electronics Pte (sensor modules), Calder Metals Ltd (castings and metals) and Northbeam Polymers Inc (polymers and consumables) - hold framework agreements with quarterly business reviews. Tier-2 suppliers are approved per category with annual reviews; Tier-3 covers spot purchases below £5,000.

Sourcing thresholds. Purchases under £500 may use the petty-cash or card route with manager approval. Between £500 and £5,000 require one competitive quote and an L3 approver. From £5,000 to £50,000, three written quotes are mandatory with an L4 approver and a documented award rationale. Above £50,000, procurement runs a formal tender with weighted scoring (quality 35%, price 30%, delivery 20%, ESG 15%) and an L5 approver signs the award.

Purchase orders. A PO is mandatory for every purchase above £500 referencing budget line, cost centre and delivery date. Goods-receipt matching against the PO is required before invoice payment; three-way matching (PO, receipt, invoice) is the default control.

Inventory discipline. Stock policy sets safety stock at 50% of lead-time demand and the reorder point at demand over lead time plus seven days of buffer. The current inventory ledger shows ${f.criticalStock} SKU lines at critical stock (below safety) and ${f.lowStock} at low stock (below reorder point) across the LON-01, MUC-02, AUS-03 and SIN-04 warehouses - buyers should clear critical lines first, prioritising long-lead imports. Tier-1 lead-time service levels must stay at or under 21 days on average.

Supplier conduct. Suppliers must accept the Supplier Code of Conduct (labour standards, anti-bribery, environmental compliance), maintain ISO 9001 certification for production parts, and permit audits with ten working days' notice. Dual sourcing is mandatory for any component family exceeding £250,000 annual spend; the board reaffirmed this in the February 2025 strategy minutes.

Payments. Standard terms are 45 days end-of-month; early-payment discounts above 1.5% are accepted. New suppliers pass sanctions and credit screening before the first PO.`,
    },
    {
      title: 'Data Governance & Retention Framework',
      source: 'company.policy.governance',
      content: `Data domains and ownership. ${COMPANY.name} groups its data into five governed domains: Finance (monthly P&L ledgers and expense claims - owned by the CFO office), People (workforce records - owned by the People Operations lead), Operations & Supply (inventory, service tickets and projects - owned by the COO office), Revenue (deal pipeline - owned by the CRO), and Corporate Registry (statutory filings - owned by the Company Secretary). Each domain has a named data steward responsible for quality, access and retention.

Quality dimensions. The stewards report monthly on completeness, validity, timeliness and consistency. Ledgers loaded into the analytics platform are validated on ingest - type checks, referential checks and duplicate detection - and failed records are quarantined with a steward notification rather than silently loaded.

Access model. Analysts query governed ledgers through read-only interfaces; direct write access to source systems is restricted to the owning function. Every analytical query is logged with duration and outcome; every agent tool invocation is persisted as an auditable step. External sharing of any Restricted dataset requires the domain steward's written approval.

Retention schedule. Financial records: seven years after the fiscal year end. Expense claims and receipts: seven years. HR records: six years after an employee leaves, with payroll records kept for the statutory minimum. Service tickets: three years after closure. Deal pipeline records: five years after close. Registry filings and officer records: permanent. Backups expire at 35 days; archives follow the same schedule as their source class.

Analytics conduct. Analyses that identify individuals (for example workforce attrition or performance segmentation) must be aggregated to groups of five or more before publication, must state their method, and must be reviewed by the People domain steward. Customer-level analysis follows contractual confidentiality terms.

Review. This framework is reviewed annually by the audit committee; the current version takes effect from January 2025.`,
    },
    {
      title: 'Remote & Hybrid Working Standard',
      source: 'company.policy.remote',
      content: `Eligibility. Roles within 40 miles of a company hub - London, Manchester, Munich, Austin, Singapore, Bengaluru or Dubai - default to hybrid: at least two days per week on-site, chosen by the team. Roles beyond hub range, and a published list of remote-friendly roles (mostly engineering, support and data positions), may be fully remote with quarterly on-site visits funded by the travel budget. Roughly ${f.remoteShare}% of the workforce currently works primarily remotely.

Working pattern. Core collaboration hours are 10:00–15:00 in the employee's local time; outside those hours, attendance at live meetings is optional and recording is expected. Asynchronous written updates are the default for status reporting. Team agreements - agreed on-site days, meeting-free blocks, response-time norms - are documented per team and reviewed twice a year.

Equipment and workspace. The company provides a laptop, monitor, keyboard and headset, plus a £600 home-office stipend on appointment (refreshable every three years) and a £150 annual connectivity contribution. Fully remote employees get a mandatory ergonomic self-assessment with funded adjustments. Insurance requires the workspace to keep company equipment secure; losses are reported under the Information Security Policy within one hour.

Security requirements. Remote work requires the managed VPN for Internal systems, full-disk encryption, screen privacy on shared spaces, and no work on public machines. Restricted data is accessed only through approved virtual desktops.

Wellbeing. Remote employees have the same wellbeing allowance as on-site staff, access to the employee assistance programme, and a right to request a desk at the nearest hub at any time. Managers hold a documented one-to-one at least fortnightly for fully remote staff to protect against isolation.

International moves. Permanent relocation to a new country requires HR, tax and immigration sign-off at least 90 days ahead; role-based eligibility continues at the company's discretion.`,
    },
    {
      title: 'Code of Business Conduct & Ethics',
      source: 'company.policy.conduct',
      content: `Standards. ${COMPANY.name} competes on engineering quality, price and service - never through improper means. Every employee, officer and contractor upholds honesty, fairness and accountability in dealing with colleagues, customers, suppliers, regulators and competitors.

Conflicts of interest. Any personal, family or financial interest that could conflict with company business must be disclosed to the Compliance Officer in writing and recorded in the conflicts register. Outside directorships, shareholdings above 5% in competitors or suppliers, and hiring or supervising family members all require pre-clearance. Decisions affecting a disclosed interest are taken by another officer.

Gifts and hospitality. Employees may accept or offer routine hospitality only when transparent, proportionate and infrequent; gifts above £75, or any cash or cash-equivalent gift, are prohibited in both directions. Client entertainment follows the Expense & Travel Policy limit of £150 per head and is always itemised. Government officials receive nothing of value without Legal's prior written approval.

Anti-bribery and competition. No payment, facilitation or inducement may be offered or accepted to secure business advantage, directly or through third parties; the anti-bribery clause flows down into every supplier and intermediary contract. Employees do not exchange competitively sensitive information, align prices or divide markets; benchmarking uses only public or legally obtained data.

Fair dealing and records. Books and records must be complete and accurate; no off-book accounts or mischaracterised expenses are permitted. The finance system's automatic breach flags are part of this control environment. Financial documents follow the retention schedule in the Data Governance & Retention Framework.

Whistleblowing. Concerns about fraud, bribery, safety, harassment or data misuse may be reported to any manager, the Compliance Officer, the Company Secretary, or the independent ethics line - anonymously if preferred. Retaliation against a good-faith reporter is itself gross misconduct.

Enforcement. Breaches are investigated under the HR disciplinary process; serious breaches end employment and may be reported to authorities. The board's audit committee receives a conduct report twice a year. This code is reviewed every January and acknowledged annually by every employee.`,
    },
    {
      title: 'FY2024 Annual Report',
      source: 'company.report.annual',
      content: `Overview. ${COMPANY.name} closed FY2024 with group revenue of ${money(f.rev2024)}, up ${f.growth2324.toFixed(1)}% on FY2023 (${money(f.rev2023)}; FY2022 closed at ${money(f.rev2022)}). Gross profit reached ${money(f.gross2024)} and EBITDA ${money(f.ebitda2024)} - a ${(f.ebitdaMargin).toFixed(1)}% group margin - with net income of ${money(f.net2024)} after a 24% effective tax charge. Year-end headcount stood at ${f.head2024} across the four divisions.

Divisional performance. ${div}. Robotics was again the growth engine, expanding ${ (f.roboticsGrowth * 100).toFixed(1) }% year on year as Gen-2 arm shipments and service attach rates climbed; Components delivered dependable volume with disciplined cost control; Services compounding continued on multi-year contracts; Aftermarket grew modestly on the installed base.

Seasonality and cash. The fourth quarter is structurally the strongest: Q4 revenue of ${money(f.q4Rev)} ran ${(f.q4Uplift).toFixed(1)}% above Q3 as industrial customers closed year-end budgets. Working capital moved in line with the seasonal build; the revolving facility remained undrawn at year end apart from the registered fixed-and-floating charge securing the working-capital line.

Operations. The service desk resolved ${f.ticketCount} tickets in the rolling year with a ${f.slaRate}% SLA achievement rate and mean customer satisfaction of ${f.avgCsat} out of 5. Inventory closed the year at approximately ${money(f.stockValue)} at cost across the four hubs, with ${f.criticalStock} critical and ${f.lowStock} low-stock SKU lines flagged for buyer action. The project portfolio ran ${f.projectCount} initiatives worth ${money(f.portfolioValue)} at budget; ${f.redProjects} are red (overrun beyond 115% burn) and ${f.amberProjects} amber, each carrying recovery plans reviewed monthly by the executive committee.

Customers and pipeline. The revenue funnel created ${f.dealCount} opportunities in the period, converting ${f.wonDeals} wins - a ${f.winRate}% win rate worth ${money(f.wonValue)} in booked contract value - and closing the year with an open pipeline of ${money(f.pipelineValue)} weighted to the Robotics and Components mix.

Compliance. The FY2024 accounts were filed with an unqualified audit opinion; the confirmation statement, PSC register and share allotments are current in the registry. No material breaches of the conduct or security policies were recorded.

Outlook. For FY2025 the board has approved a £6.4M robotics capacity investment, an Asia-Pacific hub expansion around Singapore, and continued platform modernisation. Management expects double-digit growth in Robotics with stable margins elsewhere; a fuller plan appears in the Product & Technology Roadmap FY2025.`,
    },
    {
      title: 'Q4 FY2024 Quarterly Business Review',
      source: 'company.report.qbr',
      content: `Quarter at a glance. Q4 FY2024 delivered ${money(f.q4Rev)} of group revenue - ${(f.q4Uplift).toFixed(1)}% above Q3 and the strongest quarter in company history, driven by the usual year-end capital cycle amplified by two multi-site robotics awards in November and December. Division mix held to plan: ${div}.

Service quality. The desk carried a heavier-than-normal winter load but held a ${f.slaRate}% SLA rate with satisfaction at ${f.avgCsat}/5. P1 volume stayed flat; the reopened-ticket rate remains the residual weak spot and is targeted in the H1-2025 dispatch redesign.

Cost watch. Expense claims in the quarter continued the year's pattern: ${f.breaches} flagged breaches out of ${f.expenseCount} annual claims (a ${f.breachPct}% rate) concentrated in accommodation and client entertainment. Finance will pre-approve city-rate exceptions before booking in FY2025 and re-issue the limits card to all approvers.

Inventory and supply. Buyers closed the year with ${f.criticalStock} critical and ${f.lowStock} low stock lines. Robot-arm spare kits and sensor modules dominate the critical list; the Merlion Electronics lead time of up to 45 days is the binding constraint, and dual-sourcing for both families (already board-mandated above £250k spend) is being accelerated into Q1.

Portfolio health. Of ${f.projectCount} active projects, ${f.redProjects} are red - the foundry line 4 retrofit and the EU warehouse robot rollout, both on cost overruns beyond 115% burn - and ${f.amberProjects} amber. Recovery plans gate the Q1 release of the next tranche for both. The predictive-stocking pilot passed its stage gate and expands to SIN-04 in Q2.

Pipeline. The quarter opened ${money(f.pipelineValue)} of still-open pipeline across stages with a ${f.winRate}% year-to-date win rate; negotiation-stage value is concentrated in automotive and aerospace accounts. Management guidance for Q1 FY2025 is flat-to-up sequentially given the December pull-forward risk.

H1-2025 priorities. (1) Robotics capacity investment mobilisation. (2) Critical-stock clearance with dual-source qualification. (3) Dispatch redesign to cut reopened tickets. (4) Expense-breach reduction through pre-approval discipline.`,
    },
    {
      title: 'Board Strategy Minutes - Market Expansion & Robotics Investment',
      source: 'company.report.board',
      content: `Meeting. The board of ${COMPANY.name} met on 20 February 2025 at the registered office, ${COMPANY.office}. Present: Dr. Elena Marsh (Chief Executive), Rajan Patel (Chief Financial Officer), Sofia Lindqvist (Chief Technology Officer), Marcus Webb (Chief Operating Officer), Amelia Hart (Company Secretary), Jonathan Okafor and Farah Karim (Non-Executive Directors). Quorum was confirmed and the minutes were approved for circulation.

Resolution 1 - Robotics capacity investment. The board APPROVED a £6.4M capital programme over 18 months to expand robotics assembly capacity at the Munich and Singapore hubs, adding clean-room cell capacity and test rigs for the Gen-3 controller line. The CFO confirmed funding from operating cash flow without drawing the revolving facility; the programme enters the portfolio as "Robotics R&D - Gen-3 Controller" with stage gates at months 6 and 12. Robotics revenue grew ${(f.roboticsGrowth * 100).toFixed(1)}% in FY2024 and order cover supports the capacity case.

Resolution 2 - Asia-Pacific expansion. The board APPROVED an Asia-Pacific go-to-market expansion anchored on the Singapore hub: approximately 35 additional roles across engineering, field service and sales over 24 months, a SIN-04 warehouse extension, and regional spare-parts stocking aligned to the predictive-stocking pilot. The COO owns delivery with quarterly board reporting.

Resolution 3 - Supplier dual-sourcing mandate. The board REAFFIRMED that any component family exceeding £250,000 annual spend must carry a qualified second source. Sensor modules and robot-arm spare kits - where the inventory ledger currently flags ${f.criticalStock} critical lines against long import lead times - are the first families to complete qualification, target date 30 April 2025.

Resolution 4 - ESG targets. The board ADOPTED FY2027 sustainability targets: 42% reduction in scope 1+2 emissions against the FY2024 baseline, ISO 14001 certification at all four manufacturing sites, and supplier ESG scoring in every tender above £50,000. The Sustainability portfolio reports half-yearly.

Resolution 5 - Risk register. The board REVIEWED the top risks: long-lead sensor imports (high likelihood, high impact - mitigation: dual sourcing), robotics engineering attrition (medium-high - mitigation: retention plan for high-risk, high-performance staff), foundry line 4 overrun (high impact - recovery plan in place), and FX exposure on USD procurement (medium - hedging policy extended to 80% cover). The register is maintained by the Company Secretary.

Any other business. The board noted the clean FY2024 audit opinion, the £150-per-head entertainment limit compliance campaign, and approved the appointment of Farah Karim to the audit committee. The next ordinary meeting is scheduled for 17 July 2025.`,
    },
    {
      title: 'Company Registry & Officers Directory',
      source: 'company.registry',
      content: `Registration. ${COMPANY.name} (company number ${COMPANY.number}) is a private company limited by shares, incorporated on ${COMPANY.incorporated} at ${COMPANY.office}, United Kingdom. Status: active. SIC codes: ${COMPANY.sic} (manufacture of other electrical equipment; manufacture of electronic industrial process control equipment). The company was renamed from Meridian Components Ltd. to Meridian Dynamics Ltd. following the 2019 strategy shift into robotics and services.

Officers. Dr. Elena Marsh - Chief Executive Officer, appointed 12 March 2015. Rajan Patel - Chief Financial Officer, appointed 3 June 2019. Sofia Lindqvist - Chief Technology Officer, appointed 18 September 2023. Marcus Webb - Chief Operating Officer, appointed 1 February 2020. Amelia Hart - Company Secretary, appointed 14 March 2015. Non-executive directors: Jonathan Okafor (appointed 2018, chair of the audit committee) and Farah Karim (appointed January 2025; Peter Grant resigned in 2024). People with significant control: Dr. Elena Marsh holds 28%; the remaining shareholding is spread across employee share schemes and institutional investors.

Share capital. 1,000,000 ordinary shares of £1 each (voting, dividend-entitled) plus 250,000 preference shares of £1 held by the strategic investor vehicle. The employee share option pool was increased by a 50,000-share allotment recorded in the current registry period. Mortgages and charges: one active fixed-and-floating charge securing the working-capital facility, registered in favour of the group's principal bank.

Filing history (current period). The registry carries 14 filings for the rolling two-year window - the FY2023 and FY2024 audited accounts (both unqualified), two confirmation statements, the CTO and NED appointments, the NED resignation, the ESOP share allotment, the registered-office move to Meridian Court, the PSC register update, the mortgage charge registration, the group audit report, the company-name change record and the dormant-subsidiary notice. Every filing is status "accepted" and none is overdue; the next confirmation statement falls due within twelve months of the last.

Corporate calendar. Accounts for FY2025 are due for filing by 31 December 2025 under the audit-exemption-free large-company regime; the confirmation statement renews annually; officer changes are filed within 14 days of effect. The Company Secretary (Amelia Hart) maintains the statutory registers: members, directors, secretaries, PSC, charges, and the register of people with significant control is open to inspection at the registered office by appointment.`,
    },
    {
      title: 'Product & Technology Roadmap FY2025',
      source: 'company.internal.roadmap',
      content: `Strategic frame. FY2025 investment concentrates on three thrusts: the Gen-3 robotics controller family, services platform modernisation, and predictive operations across the installed base. The roadmap is funded by the £6.4M capital programme approved in the February 2025 board minutes, with ${f.projectCount} active portfolio projects at a budgeted value of ${money(f.portfolioValue)}.

Q1–Q2 2025 - Gen-3 controller. The Gen-3 robot controller reaches pilot production at Munich: a unified control backplane, safe-stop redundancy (dual-channel, PL e compliance target) and native force control. Stage gate at month 6 requires 500-hour endurance sign-off and a 30% bill-of-materials cost reduction against Gen-2. Engineering is authorised to hire into the robotics team - the workforce plan targets engineering headcount growth (currently ${f.engCount} engineers company-wide) with emphasis on control software and safety certification.

Q2 2025 - Sensor module family. The sensor module line splits into a vibration-plus-temperature industrial variant and a washdown-rated food-and-beverage variant, addressing the two largest demand clusters in the deal pipeline. Supplier qualification with Merlion Electronics and a second source completes by 30 April under the dual-sourcing mandate.

Q3 2025 - Services platform. The customer services platform modernises intake and dispatch: unified ticket intake across email, portal, phone and chat, skills-based routing, and a reopened-ticket reduction programme targeting the current weak spot in an otherwise ${f.slaRate}% SLA-performance desk.

Q4 2025 - Predictive operations. The predictive-stocking pilot expands from a single hub to all four warehouses (LON-01, MUC-02, AUS-03, SIN-04): demand-forecast-driven reorder proposals against live inventory, engineered feature views over the ledger, and buyer workbenches that prioritise critical lines (currently ${f.criticalStock} SKUs) by lead time and demand.

Continuous tracks. Sustainability engineering runs the energy-recovery loop and ISO 14001 certification across sites; the training simulator programme supports the services desk redesign; quality completes the vision-QC rollout. Platform engineering maintains the analytics kernel - every roadmap workstream lands its telemetry in the governed ledgers so that finance, operations and revenue views stay reconciled end to end.

Dependencies and risks. Gen-3 depends on sensor dual-sourcing completing on time; predictive stocking depends on the SIN-04 warehouse extension; the services platform depends on the dispatch redesign staffing plan. The risk register scores each dependency monthly.`,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Ingestion entry point                                                */
/* ------------------------------------------------------------------ */

const HUB_SOURCES: { name: string; tables: string[]; note: string }[] = [
  {
    name: 'Meridian Dynamics - Finance & Workforce Hub',
    tables: ['ds_mer_financials', 'ds_mer_employees'],
    note: 'Company monthly P&L by division + workforce ledger.',
  },
  {
    name: 'Meridian Dynamics - Operations & Supply Hub',
    tables: ['ds_mer_inventory', 'ds_mer_tickets'],
    note: 'Warehouse inventory lines + service desk tickets.',
  },
  {
    name: 'Meridian Dynamics - Corporate & Registry Hub',
    tables: ['ds_mer_expenses', 'ds_mer_projects', 'ds_mer_deals', 'ds_mer_filings'],
    note: 'Expense claims, project portfolio, revenue pipeline + statutory filings.',
  },
];

const PROVIDER_SOURCES: { name: string; type: 'postgres' | 'mysql' | 'clickhouse'; config: Record<string, string> }[] = [
  {
    name: 'Meridian ERP Core (PostgreSQL)',
    type: 'postgres',
    config: {
      host: 'erp.meridiandynamics.internal',
      port: '5432',
      database: 'meridian_erp',
      user: 'meridian_readonly',
      password: 'Erp-Read-2025',
    },
  },
  {
    name: 'Meridian CRM Pipeline (MySQL)',
    type: 'mysql',
    config: {
      host: 'crm.meridiandynamics.internal',
      port: '3306',
      database: 'meridian_crm',
      user: 'analytics_reader',
      password: 'Crm-Read-2025',
    },
  },
  {
    name: 'Meridian Telemetry Lake (ClickHouse)',
    type: 'clickhouse',
    config: {
      host: 'telemetry.meridiandynamics.internal',
      port: '8123',
      database: 'meridian_events',
      user: 'default',
      password: 'Telemetry-Read-2025',
    },
  },
];

export interface CompanyIngestResult {
  tables: TableMeta[];
  docs: { title: string; chunkCount: number }[];
  providers: { name: string; status: string; engine: string; tables: number; rows: number }[];
}

/**
 * Materialize the full company data universe:
 *   1. drop + recreate the eight ds_mer_* ledger tables,
 *   2. register the three internal hub sources,
 *   3. register the three external providers through the connector stack and
 *      sync them (real TCP attempt → bridge mirrors in this kernel),
 *   4. compute the aggregates and index the twelve cross-linked knowledge
 *      documents into Venus.
 * Idempotent: safe to re-run at any time.
 */
export async function ingestCompanyData(): Promise<CompanyIngestResult> {
  const rng = new LCG(20250701);

  /* 1 - generate everything in memory first (docs need the aggregates). */
  const fin = generateFinancials(rng);
  const emp = generateEmployees(rng);
  const inv = generateInventory(rng);
  const tks = generateTickets(rng);
  const exp = generateExpenses(rng);
  const prj = generateProjects(rng);
  const deals = generateDeals(rng);
  const filings = generateFilings(rng);

  /* 2 - materialize the tables. */
  const tables: TableMeta[] = [];
  tables.push(
    await createMerTable(
      'ds_mer_financials',
      'month TEXT, division TEXT, revenue REAL, cogs REAL, opex REAL, gross_profit REAL, net_income REAL, ebitda REAL, headcount INTEGER',
      ['month', 'division', 'revenue', 'cogs', 'opex', 'gross_profit', 'net_income', 'ebitda', 'headcount'],
      fin.map((r) => [r.month, r.division, r.revenue, r.cogs, r.opex, r.grossProfit, r.netIncome, r.ebitda, r.headcount])
    )
  );
  tables.push(
    await createMerTable(
      'ds_mer_employees',
      'id INTEGER PRIMARY KEY, name TEXT, department TEXT, role TEXT, level TEXT, location TEXT, region TEXT, salary REAL, bonus_pct REAL, hire_date TEXT, tenure_years REAL, performance REAL, engagement REAL, training_hours INTEGER, attrition_risk REAL, is_remote INTEGER',
      ['id', 'name', 'department', 'role', 'level', 'location', 'region', 'salary', 'bonus_pct', 'hire_date', 'tenure_years', 'performance', 'engagement', 'training_hours', 'attrition_risk', 'is_remote'],
      emp.map((r) => [r.id, r.name, r.department, r.role, r.level, r.location, r.region, r.salary, r.bonusPct, r.hireDate, r.tenureYears, r.performance, r.engagement, r.trainingHours, r.attritionRisk, r.isRemote])
    )
  );
  tables.push(
    await createMerTable(
      'ds_mer_inventory',
      'sku TEXT, product_line TEXT, category TEXT, warehouse TEXT, region TEXT, supplier TEXT, unit_cost REAL, stock_qty INTEGER, reorder_point INTEGER, safety_stock INTEGER, lead_time_days INTEGER, avg_weekly_demand INTEGER, stock_status TEXT, last_count_date TEXT',
      ['sku', 'product_line', 'category', 'warehouse', 'region', 'supplier', 'unit_cost', 'stock_qty', 'reorder_point', 'safety_stock', 'lead_time_days', 'avg_weekly_demand', 'stock_status', 'last_count_date'],
      inv.map((r) => [r.sku, r.productLine, r.category, r.warehouse, r.region, r.supplier, r.unitCost, r.stockQty, r.reorderPoint, r.safetyStock, r.leadTimeDays, r.avgWeeklyDemand, r.stockStatus, r.lastCountDate])
    )
  );
  tables.push(
    await createMerTable(
      'ds_mer_tickets',
      'ticket_id TEXT, created_date TEXT, channel TEXT, priority TEXT, category TEXT, department TEXT, region TEXT, first_response_hours REAL, resolution_hours REAL, sla_met INTEGER, csat REAL, reopened INTEGER',
      ['ticket_id', 'created_date', 'channel', 'priority', 'category', 'department', 'region', 'first_response_hours', 'resolution_hours', 'sla_met', 'csat', 'reopened'],
      tks.map((r) => [r.ticketId, r.createdDate, r.channel, r.priority, r.category, r.department, r.region, r.firstResponseHours, r.resolutionHours, r.slaMet, r.csat, r.reopened])
    )
  );
  tables.push(
    await createMerTable(
      'ds_mer_expenses',
      'claim_id TEXT, submit_date TEXT, employee_dept TEXT, expense_category TEXT, amount REAL, currency TEXT, cost_center TEXT, payment_method TEXT, status TEXT, policy_flag TEXT, approver_level TEXT',
      ['claim_id', 'submit_date', 'employee_dept', 'expense_category', 'amount', 'currency', 'cost_center', 'payment_method', 'status', 'policy_flag', 'approver_level'],
      exp.map((r) => [r.claimId, r.submitDate, r.employeeDept, r.expenseCategory, r.amount, r.currency, r.costCenter, r.paymentMethod, r.status, r.policyFlag, r.approverLevel])
    )
  );
  tables.push(
    await createMerTable(
      'ds_mer_projects',
      'project_id TEXT, name TEXT, portfolio TEXT, sponsor_dept TEXT, phase TEXT, health TEXT, budget REAL, actual_cost REAL, burn_rate_pct REAL, start_date TEXT, due_date TEXT, milestones_done INTEGER, milestones_total INTEGER, risk_score INTEGER',
      ['project_id', 'name', 'portfolio', 'sponsor_dept', 'phase', 'health', 'budget', 'actual_cost', 'burn_rate_pct', 'start_date', 'due_date', 'milestones_done', 'milestones_total', 'risk_score'],
      prj.map((r) => [r.projectId, r.name, r.portfolio, r.sponsorDept, r.phase, r.health, r.budget, r.actualCost, r.burnRatePct, r.startDate, r.dueDate, r.milestonesDone, r.milestonesTotal, r.riskScore])
    )
  );
  tables.push(
    await createMerTable(
      'ds_mer_deals',
      'deal_id TEXT, created_date TEXT, region TEXT, industry TEXT, source TEXT, stage TEXT, amount REAL, probability REAL, owner_dept TEXT, expected_close TEXT, days_in_stage INTEGER, won INTEGER',
      ['deal_id', 'created_date', 'region', 'industry', 'source', 'stage', 'amount', 'probability', 'owner_dept', 'expected_close', 'days_in_stage', 'won'],
      deals.map((r) => [r.dealId, r.createdDate, r.region, r.industry, r.source, r.stage, r.amount, r.probability, r.ownerDept, r.expectedClose, r.daysInStage, r.won])
    )
  );
  tables.push(
    await createMerTable(
      'ds_mer_filings',
      'filing_date TEXT, filing_type TEXT, description TEXT, officer TEXT, category TEXT, status TEXT, next_due TEXT',
      ['filing_date', 'filing_type', 'description', 'officer', 'category', 'status', 'next_due'],
      filings.map((r) => [r.filingDate, r.filingType, r.description, r.officer, r.category, r.status, r.nextDue])
    )
  );

  /* 3 - register sources (idempotent: clear previous company rows first). */
  await db.dataSource.deleteMany({
    where: { OR: [{ name: { startsWith: 'Meridian Dynamics' } }, { name: { contains: 'Meridian' } }] },
  });
  for (const hub of HUB_SOURCES) {
    const hubTables = tables.filter((t) => hub.tables.includes(t.name));
    const rowCount = hubTables.reduce((a, t) => a + t.rowCount, 0);
    await db.dataSource.create({
      data: {
        name: hub.name,
        type: 'sqlite',
        status: 'connected',
        engine: 'internal',
        configJson: JSON.stringify({ note: hub.note, company: COMPANY.name }),
        tablesJson: JSON.stringify(hubTables),
        rowCount,
        sizeKb: Math.round(rowCount * 0.22 * 10) / 10,
        message: `Company ledger materialized (${rowCount} rows across ${hubTables.length} tables).`,
        lastSyncAt: new Date(),
      },
    });
  }

  /* 4 - external providers through the connector stack, then sync. */
  const providers: CompanyIngestResult['providers'] = [];
  for (const provider of PROVIDER_SOURCES) {
    const source = await registerSource(provider.name, provider.type, provider.config);
    try {
      const sync = await syncSource(source.id);
      providers.push({
        name: provider.name,
        status: sync.status,
        engine: sync.status === 'connected' ? 'external' : 'bridge',
        tables: sync.tables?.length ?? 0,
        rows: sync.tables?.reduce((a, t) => a + t.rowCount, 0) ?? 0,
      });
    } catch {
      providers.push({ name: provider.name, status: source.status, engine: source.engine, tables: 0, rows: 0 });
    }
  }

  /* 5 - knowledge documents (numbers interpolated from the ledgers above). */
  const facts = computeFacts(fin, emp, inv, tks, exp, prj, deals);
  const docs: { title: string; chunkCount: number }[] = [];
  for (const doc of companyDocs(facts)) {
    const created = await addDoc(doc.title, doc.content, doc.source);
    docs.push({ title: created.title, chunkCount: created.chunkCount });
  }

  return { tables, docs, providers };
}

/** Company profile constants (for seeding summaries / verification). */
export const COMPANY_PROFILE = COMPANY;
