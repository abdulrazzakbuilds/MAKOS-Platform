// GET /api/makos/enterprise/state - the demo shell bootstrap: boot state,
// tenant, departments, personas, channels, dataset manifest, demo picks,
// live company counts. One call powers the whole workspace header.
import { NextResponse } from 'next/server';
import { db, parseJson } from '@/lib/makos/enterprise/db';
import { ensureEnterpriseBooted, demoCasePicks } from '@/lib/makos/enterprise/seed';
import { TENANT, DEPARTMENTS, PERSONAS, CHANNELS, BPI_SOURCE_REPORTED } from '@/lib/makos/enterprise/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const boot = await ensureEnterpriseBooted();
    const [manifest, picks] = await Promise.all([
      db.entDatasetManifest.findFirst({ where: { name: BPI_SOURCE_REPORTED.dataset } }),
      demoCasePicks(),
    ]);
    const [cases, openTasks, messages, approvalsPending, actions, cclEntries, audit, items, events] = await Promise.all([
      db.entCase.count(),
      db.entTask.count({ where: { status: { in: ['OPEN', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS'] } } }),
      db.entMessage.count(),
      db.entApprovalRequest.count({ where: { status: 'PENDING' } }),
      db.entSandboxAction.count(),
      db.entCclEntry.count(),
      db.entAuditEvent.count(),
      db.entPurchaseItem.count(),
      db.entBpiEvent.count(),
    ]);
    const tasks = await db.entTask.findMany({ where: { status: { in: ['OPEN', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS'] } } });
    // v0.19 - the open cases themselves: an approver (or any entitled
    // person) must be able to walk straight into an existing case without
    // re-running the investigation. The working day continues where it left
    // off, not from a cold start every time.
    const openCaseRows = await db.entCase.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 12,
      select: { caseCode: true, title: true, status: true, severity: true, ownerCode: true, updatedAt: true },
    });
    const caseList = openCaseRows.map((c) => ({
      caseCode: c.caseCode, title: c.title, status: c.status, severity: c.severity, ownerCode: c.ownerCode, updatedAt: c.updatedAt.toISOString(),
    }));
    const deptWorkload = DEPARTMENTS.map((d) => ({
      code: d.code,
      name: d.name,
      openTasks: tasks.filter((t) => t.targetDeptCode === d.code).length,
    }));
    const channels = await db.entChannel.findMany({ orderBy: { sortOrder: 'asc' } });
    const channelList: { name: string; channelType: string; description: string; messageCount: number; departmentCode: string | null }[] = [];
    for (const c of channels) {
      const count = await db.entMessage.count({ where: { channelId: c.id } });
      channelList.push({ name: c.name, channelType: c.channelType, description: c.description, messageCount: count, departmentCode: c.departmentCode });
    }
    return NextResponse.json({
      ok: true,
      boot,
      tenant: TENANT,
      departments: DEPARTMENTS,
      personas: PERSONAS,
      channels: channelList,
      channelSpecs: CHANNELS,
      demoPicks: picks,
      manifest: manifest
        ? {
            name: manifest.name, publisher: manifest.publisher, doi: manifest.doi, licence: manifest.licence,
            sourceUrl: manifest.sourceUrl, fileSha256: manifest.fileSha256, downloadedAt: manifest.downloadedAt,
            importVersion: manifest.importVersion,
            sourceReported: parseJson<Record<string, number>>(manifest.sourceCountsJson, {}),
            loaded: parseJson<Record<string, unknown>>(manifest.loadedCountsJson, {}),
            notes: manifest.notes,
          }
        : null,
      counts: { cases, openTasks, messages, approvalsPending, actions, cclEntries, audit, items, events },
      caseList,
      deptWorkload,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: { code: 'STATE_FAILED', message: (e as Error).message } }, { status: 500 });
  }
}
