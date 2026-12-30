// MAKOS admin/keys/[id] — Revoke an API key (soft-delete: marks revoked=true,
// keeps the audit ledger intact). Hard delete is reserved for GDPR-style
// erasure in a future round.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';
import { getPrincipalUser, audit } from '@/lib/makos/core/security';

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withMakos(req, async () => {
    const { id } = await params;
    if (!id) throw new Error('id is required');
    const principal = await getPrincipalUser();
    const existing = await db.apiKey.findFirst({ where: { id, userId: principal.id } });
    if (!existing) throw new Error('key not found');
    await db.apiKey.update({ where: { id }, data: { revoked: true } });
    await audit({
      userId: principal.id,
      plane: 'core',
      action: 'apikey.revoke',
      resourceType: 'ApiKey',
      resourceId: id,
      status: 'ok',
      details: { name: existing.name, prefix: existing.prefix },
    });
    return { id, revoked: true };
  });
}

export const dynamic = 'force-dynamic';
