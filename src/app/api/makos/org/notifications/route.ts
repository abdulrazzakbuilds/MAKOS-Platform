/**
 * Organization Core API - in-app notifications.
 * GET → list (optionally unread-first)
 */
import { db } from '@/lib/db';
import { ensureOrgBoot } from '@/lib/makos/org/org-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { companyId } = await ensureOrgBoot();
  const limit = Math.min(Number(new URL(request.url).searchParams.get('limit') ?? 50), 200);
  const notifications = await db.orgNotification.findMany({
    where: { companyId },
    orderBy: [{ readAt: 'asc' }, { createdAt: 'desc' }],
    take: limit,
  });
  return Response.json({ ok: true, data: notifications, unread: notifications.filter((n) => !n.readAt).length });
}

export async function POST(request: Request) {
  const { companyId } = await ensureOrgBoot();
  const body = (await request.json()) as { markAllRead?: boolean; id?: string };
  if (body.markAllRead) {
    await db.orgNotification.updateMany({ where: { companyId, readAt: null }, data: { readAt: new Date() } });
    return Response.json({ ok: true });
  }
  if (body.id) {
    await db.orgNotification.updateMany({ where: { id: body.id, companyId }, data: { readAt: new Date() } });
  }
  return Response.json({ ok: true });
}
