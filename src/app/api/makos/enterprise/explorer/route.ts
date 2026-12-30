// GET /api/makos/enterprise/explorer — the real-data Data Explorer.
//   ?caseId=<id>          → full item detail incl. the source event timeline
//   ?category=&vendor=&q=&page=&star= → filtered purchase-item list
import { NextResponse } from 'next/server';
import { db, parseJson, syntheticEventsFor } from '@/lib/makos/enterprise/db';
import { ensureEnterpriseBooted } from '@/lib/makos/enterprise/seed';
import { BPI_SOURCE_REPORTED } from '@/lib/makos/enterprise/types';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await ensureEnterpriseBooted();
    const url = new URL(req.url);
    const caseId = url.searchParams.get('caseId');
    if (caseId) {
      const item = await db.entPurchaseItem.findUnique({ where: { caseId } });
      if (!item) return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND' } }, { status: 404 });
      const [events, overlays] = await Promise.all([
        db.entBpiEvent.findMany({ where: { caseId }, orderBy: [{ eventTime: 'asc' }, { seq: 'asc' }] }),
        db.entScenarioOverlay.findMany({ where: { caseId }, orderBy: { scenarioVersion: 'asc' } }),
      ]);
      const entCase = await db.entCase.findFirst({ where: { sourceCaseId: caseId } });
      return NextResponse.json({
        ok: true,
        item: {
          ...item,
          flags: parseJson<Record<string, string>>(item.flagsJson, {}),
          analysis: parseJson<Record<string, unknown>>(item.analysisJson, {}),
        },
        events,
        overlays,
        case: entCase ? { caseCode: entCase.caseCode, status: entCase.status, severity: entCase.severity } : null,
      });
    }

    const category = url.searchParams.get('category') ?? '';
    const vendor = url.searchParams.get('vendor') ?? '';
    const q = (url.searchParams.get('q') ?? '').trim();
    const starOnly = url.searchParams.get('star') === '1';
    const page = Math.max(1, Number(url.searchParams.get('page') ?? '1'));
    const perPage = 20;

    const where: Record<string, unknown> = {};
    if (category) where.itemCategory = category;
    if (vendor) where.vendorCode = vendor;
    if (starOnly) where.isDemoStar = true;
    if (q) {
      where.OR = [
        { caseId: { contains: q } },
        { vendorCode: { contains: q } },
        { companyCode: { contains: q } },
        { docCode: { contains: q } },
        { spendParent: { contains: q } },
      ];
    }
    const [items, total, categories, vendors] = await Promise.all([
      db.entPurchaseItem.findMany({
        where,
        orderBy: [{ isDemoStar: 'desc' }, { amount: 'desc' }],
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      db.entPurchaseItem.count({ where }),
      db.entPurchaseItem.groupBy({ by: ['itemCategory'], _count: { caseId: true }, orderBy: { _count: { caseId: 'desc' } } }),
      db.entBpiVendor.count(),
    ]);
    const manifest = await db.entDatasetManifest.findFirst({ where: { name: BPI_SOURCE_REPORTED.dataset } });
    return NextResponse.json({
      ok: true,
      items: items.map((i) => ({ ...i, analysis: parseJson<Record<string, unknown>>(i.analysisJson, {}) })),
      total,
      page,
      perPage,
      categoryCounts: categories.map((c) => ({ category: c.itemCategory, count: c._count.caseId })),
      vendorCount: vendors,
      manifest: manifest ? { importVersion: manifest.importVersion, sha: manifest.fileSha256.slice(0, 16), downloadedAt: manifest.downloadedAt } : null,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: { code: 'EXPLORER_FAILED', message: (e as Error).message } }, { status: 500 });
  }
}
