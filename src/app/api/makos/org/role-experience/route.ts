/**
 * Organization Core API — Role Experience (v0.16).
 *
 * GET  → the experience map: personas, probe catalog, demo delegations and
 *        the acting person's role brief. Read-only.
 * POST → fire a probe: a REAL, audited policy decision with the full layered
 *        trace, evaluated as the acting person.
 */
import { db } from '@/lib/db';
import { ensureOrgBoot } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { PROBE_CATALOG, PROBE_GROUPS, resolveProbeContext, runProbe, type ProbeSpec } from '@/lib/makos/org/probes';
import { ROLE_META, isPlatformRole } from '@/lib/makos/org/roles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const [employees, departments, ctx] = await Promise.all([
      db.orgEmployee.findMany({
        where: { companyId: acting.companyId },
        orderBy: [{ roleKey: 'asc' }, { createdAt: 'asc' }],
      }),
      db.orgDepartment.findMany({ where: { companyId: acting.companyId }, select: { id: true, name: true, slug: true } }),
      resolveProbeContext(acting.companyId),
    ]);
    const deptById: Record<string, string> = {};
    for (const d of departments) deptById[d.id] = d.name;

    const personas = employees
      .filter((e) => isPlatformRole(e.roleKey))
      .map((e) => ({
        id: e.id,
        fullName: e.fullName,
        title: e.title,
        email: e.email,
        roleKey: e.roleKey,
        roleLabel: ROLE_META[e.roleKey as keyof typeof ROLE_META]?.label ?? e.roleKey,
        departmentName: e.departmentId ? deptById[e.departmentId] ?? null : null,
        ceiling: e.classificationCeiling,
        status: e.status,
      }));

    return Response.json({
      ok: true,
      data: {
        personas,
        groups: PROBE_GROUPS,
        probes: PROBE_CATALOG.map((p) => ({
          id: p.id,
          group: p.group,
          label: p.label,
          point: p.point,
          expected: p.expected,
          action: `${p.input.action} · ${p.input.resourceType}${p.input.resourceKey ? `:${p.input.resourceKey}` : ''}${p.input.resourceDeptSlug ? ` (dept: ${p.input.resourceDeptSlug})` : ''}`,
          forcesSubject: Boolean(p.input.forceSubjectEmail) || Boolean(p.input.agent),
        })),
        demoDelegations: await db.orgDelegatedCredential.findMany({
          where: { companyId: acting.companyId, status: 'active' },
          select: { id: true, agentName: true, allowedActionsJson: true, expiresAt: true },
        }),
      },
    });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { probeId?: string };
    const probe = PROBE_CATALOG.find((p) => p.id === body.probeId) as ProbeSpec | undefined;
    if (!probe) return Response.json({ ok: false, error: 'Unknown probe id' }, { status: 400 });
    const ctx = await resolveProbeContext(acting.companyId);
    const result = await runProbe(acting.companyId, probe, ctx, { employeeId: acting.employeeId });
    return Response.json({ ok: true, data: result });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
