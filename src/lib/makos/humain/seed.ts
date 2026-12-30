/**
 * HUMAIN seed - the master agent's bootstrap universe:
 *  - 50 enterprise AI company tenants for the fleet console
 *  - starter curated memories (operator + company + fleet scopes)
 *  - builtin skills (procedural memory the agent reuses and self-improves)
 * Idempotent: re-running refreshes rows in place.
 */
import { db } from '@/lib/db';

/* ------------------------------- 50 AI companies ---------------------------- */

interface TenantSeed {
  code: string;
  name: string;
  sector: string;
  region: string;
  tier: 'flagship' | 'scale' | 'growth' | 'pilot';
  status: 'active' | 'deploying' | 'pausing' | 'incident';
  health: number;
  agents: number;
  models: number;
  spend: number; // monthly USD
  incidents: number;
  uptime: number;
  dataGb: number;
  use: string;
}

/** Deterministic pseudo-random in [min, max) - stable across reseeds. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

const SECTORS = [
  'Applied AI', 'FinTech AI', 'HealthTech AI', 'Robotics AI', 'AI Infrastructure',
  'Legal AI', 'Retail AI', 'AI Security', 'Autonomous Mobility', 'Climate AI',
  'AI Media', 'Industrial AI', 'Agentic Platforms', 'AI Research Labs', 'Voice AI',
];

const REGIONS = ['EMEA', 'AMER', 'APAC', 'LATAM'];

const NAME_STEMS = [
  'Vertex', 'Helion', 'Kestrel', 'Nyx', 'Orionis', 'Pallas', 'Quasar', 'Rigel',
  'Sable', 'Talos', 'Umbra', 'Vanta', 'Wren', 'Xenon', 'Yara', 'Zephyr',
  'Aria', 'Borealis', 'Cinder', 'Draco', 'Eos', 'Ferrum', 'Graviton', 'Halo',
  'Ionis', 'Juno', 'Kronos', 'Lyra', 'Mirage', 'Nimbus', 'Obelisk', 'Prism',
  'Quantum', 'Radiant', 'Solstice', 'Tundra', 'Ursa', 'Vela', 'Warp', 'Xerra',
  'Yield', 'Zenith', 'Aurora', 'Basalt', 'Comet', 'Dynamo', 'Echo', 'Flux',
  'Gaia', 'Horizon',
];

const SUFFIX = ['Dynamics', 'Systems', 'Labs', 'Intelligence', 'Robotics', 'Analytics', 'Networks', 'Works', 'Core', 'AI'];

const USES = [
  'Autonomous analytics', 'Agent copilots', 'Document intelligence', 'Forecast platforms',
  'Conversational ops', 'Vision inspection', 'Fraud detection', 'Research automation',
  'Supply-chain agents', 'Customer intelligence', 'Code generation', 'Voice automation',
];

const FLAGSHIP_USES = [
  'Fleet-scale agent orchestration', 'Enterprise decision intelligence',
  'Autonomous data operations', 'Planetary-scale ML platforms',
];

export function buildTenants(): TenantSeed[] {
  const rand = rng(20250704);
  const tenants: TenantSeed[] = [];
  for (let i = 0; i < 50; i++) {
    const stem = NAME_STEMS[i % NAME_STEMS.length];
    const suffix = SUFFIX[Math.floor(rand() * SUFFIX.length)];
    const name = `${stem} ${suffix}`;
    const sector = SECTORS[i % SECTORS.length];
    const region = REGIONS[Math.floor(rand() * REGIONS.length)];
    // Tier distribution: 6 flagship, 14 scale, 20 growth, 10 pilot.
    const tier: TenantSeed['tier'] =
      i < 6 ? 'flagship' : i < 20 ? 'scale' : i < 40 ? 'growth' : 'pilot';
    const healthBase = tier === 'flagship' ? 93 : tier === 'scale' ? 87 : tier === 'growth' ? 80 : 74;
    const health = Math.min(99.9, Math.round((healthBase + rand() * 8) * 10) / 10);
    const incidentRoll = rand();
    const status: TenantSeed['status'] =
      incidentRoll > 0.94 ? 'incident' : incidentRoll > 0.88 ? 'deploying' : incidentRoll > 0.85 ? 'pausing' : 'active';
    const agents =
      tier === 'flagship' ? 60 + Math.floor(rand() * 90) :
      tier === 'scale' ? 24 + Math.floor(rand() * 40) :
      tier === 'growth' ? 8 + Math.floor(rand() * 18) : 2 + Math.floor(rand() * 7);
    const models =
      tier === 'flagship' ? 18 + Math.floor(rand() * 22) :
      tier === 'scale' ? 8 + Math.floor(rand() * 12) :
      tier === 'growth' ? 3 + Math.floor(rand() * 6) : 1 + Math.floor(rand() * 3);
    const spend =
      tier === 'flagship' ? 180_000 + rand() * 420_000 :
      tier === 'scale' ? 42_000 + rand() * 120_000 :
      tier === 'growth' ? 9_000 + rand() * 30_000 : 1_200 + rand() * 7_000;
    const incidents = status === 'incident' ? 2 + Math.floor(rand() * 4) : Math.floor(rand() * 3);
    const uptime = Math.round((99.0 + rand() * 0.99) * 100) / 100;
    const dataGb =
      tier === 'flagship' ? 8_000 + rand() * 42_000 :
      tier === 'scale' ? 1_500 + rand() * 6_000 :
      tier === 'growth' ? 200 + rand() * 1_400 : 40 + rand() * 200;
    const use = tier === 'flagship'
      ? FLAGSHIP_USES[i % FLAGSHIP_USES.length]
      : USES[i % USES.length];
    tenants.push({
      code: `AI-${String(i + 1).padStart(2, '0')}`,
      name,
      sector,
      region,
      tier,
      status,
      health,
      agents,
      models,
      spend: Math.round(spend),
      incidents,
      uptime,
      dataGb: Math.round(dataGb * 10) / 10,
      use,
    });
  }
  return tenants;
}

function buildTrend(health: number, seed: number): number[] {
  const rand = rng(seed);
  const points: number[] = [];
  for (let i = 0; i < 14; i++) {
    const drift = Math.sin(i / 3.2) * 3 + (rand() - 0.5) * 4;
    points.push(Math.round(Math.min(100, Math.max(55, health + drift)) * 10) / 10);
  }
  return points;
}

export async function seedFleet(): Promise<{ tenants: number }> {
  const tenants = buildTenants();
  await db.fleetTenant.deleteMany({});
  let i = 0;
  for (const t of tenants) {
    await db.fleetTenant.create({
      data: {
        code: t.code,
        name: t.name,
        sector: t.sector,
        region: t.region,
        tier: t.tier,
        status: t.status,
        healthScore: t.health,
        agentsCount: t.agents,
        modelsCount: t.models,
        monthlySpend: t.spend,
        incidents30d: t.incidents,
        uptimePct: t.uptime,
        dataVolumeGb: t.dataGb,
        primaryUse: t.use,
        mrrUsd: Math.round(t.spend * (0.28 + (i % 7) * 0.02)),
        trendJson: JSON.stringify(buildTrend(t.health, 9000 + i * 137)),
        lastActivity: new Date(Date.now() - Math.floor((i % 11) * 3600_000)),
      },
    });
    i++;
  }
  return { tenants: tenants.length };
}

/* -------------------------------- memories ---------------------------------- */

const MEMORIES: {
  scope: string; kind: string; content: string; tags: string[]; importance: number;
}[] = [
  {
    scope: 'operator',
    kind: 'profile',
    content:
      'The operator prefers dense, instrument-panel style answers: lead with the number, then the driver, then one actionable next step. English, technical register.',
    tags: ['operator', 'communication'],
    importance: 0.9,
  },
  {
    scope: 'operator',
    kind: 'preference',
    content:
      'Charts should use the MAKOS four-accent palette (amber, emerald, vermilion, rose) - never blue.',
    tags: ['style', 'charts'],
    importance: 0.7,
  },
  {
    scope: 'company',
    kind: 'fact',
    content:
      'Meridian Dynamics Ltd. is the primary company whose ledgers live in Mercury: finance, workforce, inventory, service desk, expenses, projects, deals and registry datasets.',
    tags: ['company', 'data'],
    importance: 0.8,
  },
  {
    scope: 'fleet',
    kind: 'insight',
    content:
      'The fleet spans 50 enterprise AI company tenants across 15 sectors; flagship tiers carry 60-150 agents each and dominate monthly spend.',
    tags: ['fleet', 'tenants'],
    importance: 0.75,
  },
  {
    scope: 'mission',
    kind: 'fact',
    content:
      'HUMAIN is the master orchestrator: it reasons step-by-step, calls any kernel tool, delegates to ATLAS (visualization) and NOVA (data mining), and persists what it learns.',
    tags: ['humain', 'architecture'],
    importance: 0.85,
  },
];

export async function seedMemories(): Promise<{ memories: number }> {
  await db.humainMemory.deleteMany({});
  for (const m of MEMORIES) {
    await db.humainMemory.create({
      data: {
        scope: m.scope,
        kind: m.kind,
        content: m.content,
        tags: JSON.stringify(m.tags),
        importance: m.importance,
      },
    });
  }
  return { memories: MEMORIES.length };
}

/* --------------------------------- skills ----------------------------------- */

const SKILLS: {
  slug: string; name: string; description: string;
  steps: string[]; tools: string[]; origin: string;
}[] = [
  {
    slug: 'fleet-health-sweep',
    name: 'Fleet Health Sweep',
    description:
      'Survey the 50-tenant fleet: rank by health, flag incidents, quantify spend exposure and propose the first three interventions.',
    steps: [
      'Call fleet_status to pull all 50 tenants with KPIs.',
      'Rank tenants by healthScore ascending; isolate status=incident tenants.',
      'Aggregate monthly spend at risk from the bottom decile.',
      'Produce a triage table artifact and a prioritized recommendation list.',
    ],
    tools: ['fleet_status', 'sql_query', 'create_visualization'],
    origin: 'builtin',
  },
  {
    slug: 'revenue-deep-dive',
    name: 'Revenue Deep Dive',
    description:
      'End-to-end revenue analysis over any ledger: trend, segmentation, forecast and an executive dashboard.',
    steps: [
      'List datasets and pick the finance ledger (ds_mer_financials or equivalent).',
      'Profile the dataset, then aggregate revenue by division and month.',
      'Run a Holt-Winters forecast for the next quarters.',
      'Build a line chart + division breakdown + KPI metrics, assemble into a dashboard.',
    ],
    tools: ['list_datasets', 'profile_dataset', 'sql_query', 'forecast_trend', 'create_visualization'],
    origin: 'builtin',
  },
  {
    slug: 'knowledge-grounded-brief',
    name: 'Knowledge-Grounded Brief',
    description:
      'Answer any policy or company-record question with citations, then archive the conclusion as a report.',
    steps: [
      'Search the knowledge base with knowledge_search (top 5).',
      'Synthesize the answer with explicit source citations.',
      'If the operator asks to keep it, generate a Mars report artifact.',
    ],
    tools: ['knowledge_search', 'run_task'],
    origin: 'builtin',
  },
  {
    slug: 'web-intelligence-scan',
    name: 'Web Intelligence Scan',
    description:
      'Research any external topic: live web search, read the top pages, synthesize a briefing with links.',
    steps: [
      'web_search the topic (8 results).',
      'web_read the 2-3 most promising URLs.',
      'Synthesize a briefing with cited links and a Mars report artifact on request.',
    ],
    tools: ['web_search', 'web_read', 'run_task'],
    origin: 'builtin',
  },
];

export async function seedSkills(): Promise<{ skills: number }> {
  await db.humainSkill.deleteMany({});
  for (const s of SKILLS) {
    await db.humainSkill.create({
      data: {
        slug: s.slug,
        name: s.name,
        description: s.description,
        stepsJson: JSON.stringify(s.steps),
        toolsJson: JSON.stringify(s.tools),
        origin: s.origin,
      },
    });
  }
  return { skills: SKILLS.length };
}

/** Full HUMAIN universe seed. */
export async function seedHumain(): Promise<{
  tenants: number; memories: number; skills: number;
}> {
  const fleet = await seedFleet();
  const memories = await seedMemories();
  const skills = await seedSkills();
  return { ...fleet, ...memories, ...skills };
}
