/**
 * HUMAIN fleet library — the enterprise tenant constellation.
 * 50 AI-company tenants with live KPIs, filters and sector rollups.
 */
import { db } from '@/lib/db';
import type { FleetKpis, FleetOverview, FleetTenant } from '@/types/makos';

interface TenantRow {
  id: string; code: string; name: string; sector: string; region: string; tier: string;
  status: string; healthScore: number; agentsCount: number; modelsCount: number;
  monthlySpend: number; incidents30d: number; uptimePct: number; dataVolumeGb: number;
  primaryUse: string; mrrUsd: number; trendJson: string; lastActivity: Date;
}

function toTenant(row: TenantRow): FleetTenant {
  let trend: number[] = [];
  try {
    const parsed = JSON.parse(row.trendJson) as unknown;
    if (Array.isArray(parsed)) trend = parsed.map(Number).filter((n) => Number.isFinite(n));
  } catch {
    trend = [];
  }
  const tier = (['flagship', 'scale', 'growth', 'pilot'] as const).includes(
    row.tier as FleetTenant['tier']
  )
    ? (row.tier as FleetTenant['tier'])
    : 'growth';
  const status = (['active', 'deploying', 'pausing', 'incident'] as const).includes(
    row.status as FleetTenant['status']
  )
    ? (row.status as FleetTenant['status'])
    : 'active';
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    sector: row.sector,
    region: row.region,
    tier,
    status,
    healthScore: row.healthScore,
    agentsCount: row.agentsCount,
    modelsCount: row.modelsCount,
    monthlySpend: row.monthlySpend,
    incidents30d: row.incidents30d,
    uptimePct: row.uptimePct,
    dataVolumeGb: row.dataVolumeGb,
    primaryUse: row.primaryUse,
    mrrUsd: row.mrrUsd,
    trend,
    lastActivity: row.lastActivity.toISOString(),
  };
}

export async function getFleetOverview(): Promise<FleetOverview> {
  const rows = await db.fleetTenant.findMany({ orderBy: { code: 'asc' } });
  const tenants = rows.map(toTenant);

  const kpis: FleetKpis = {
    tenants: tenants.length,
    active: tenants.filter((t) => t.status === 'active').length,
    incidents: tenants.filter((t) => t.status === 'incident').length,
    avgHealth:
      tenants.length > 0
        ? Math.round((tenants.reduce((a, t) => a + t.healthScore, 0) / tenants.length) * 10) / 10
        : 0,
    totalSpend: tenants.reduce((a, t) => a + t.monthlySpend, 0),
    totalMrr: tenants.reduce((a, t) => a + t.mrrUsd, 0),
    totalAgents: tenants.reduce((a, t) => a + t.agentsCount, 0),
    totalModels: tenants.reduce((a, t) => a + t.modelsCount, 0),
    totalDataGb: Math.round(tenants.reduce((a, t) => a + t.dataVolumeGb, 0) * 10) / 10,
    sectors: new Set(tenants.map((t) => t.sector)).size,
  };

  return {
    kpis,
    tenants,
    sectors: Array.from(new Set(tenants.map((t) => t.sector))).sort(),
  };
}

/** Compact fleet digest for the HUMAIN system prompt (token-lean). */
export async function fleetDigest(): Promise<string> {
  const { kpis, tenants } = await getFleetOverview();
  const worst = [...tenants]
    .sort((a, b) => a.healthScore - b.healthScore)
    .slice(0, 4)
    .map((t) => `${t.code} ${t.name} (health ${t.healthScore}, ${t.status}, ${t.sector})`);
  const top = [...tenants]
    .sort((a, b) => b.monthlySpend - a.monthlySpend)
    .slice(0, 3)
    .map((t) => `${t.code} ${t.name} ($${Math.round(t.monthlySpend / 1000)}K/mo, ${t.tier})`);
  return (
    `Fleet: ${kpis.tenants} AI-company tenants · ${kpis.sectors} sectors · avg health ${kpis.avgHealth} · ` +
    `${kpis.active} active / ${kpis.incidents} in incident · $${Math.round(kpis.totalSpend / 1000)}K total monthly spend · ` +
    `${kpis.totalAgents} agents deployed. Lowest health: ${worst.join(' | ')}. Top spend: ${top.join(' | ')}.`
  );
}
