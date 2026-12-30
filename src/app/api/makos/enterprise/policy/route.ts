// GET /api/makos/enterprise/policy — the Policy Library: both profiles
// (A government reference library + B internal demonstration policy) with
// clauses, edition metadata and jurisdiction caveats. Supports the
// edition-comparison journey (§5.5).
import { NextResponse } from 'next/server';
import { db } from '@/lib/makos/enterprise/db';
import { ensureEnterpriseBooted } from '@/lib/makos/enterprise/seed';
import { RULE_CATALOG } from '@/lib/makos/enterprise/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureEnterpriseBooted();
    const [documents, clauses] = await Promise.all([
      db.entPolicyDocument.findMany({ orderBy: [{ profile: 'asc' }, { sortOrder: 'asc' }] }),
      db.entPolicyClause.findMany({ orderBy: [{ documentEdition: 'asc' }, { clauseCode: 'asc' }] }),
    ]);
    return NextResponse.json({
      ok: true,
      documents,
      clauses,
      ruleCatalog: RULE_CATALOG,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: { code: 'POLICY_FAILED', message: (e as Error).message } }, { status: 500 });
  }
}
