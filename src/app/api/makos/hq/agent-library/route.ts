/**
 * MAKOS AI HQ API - /api/makos/hq/agent-library
 *
 * The wshobson/agents Tool/Skill Library (488 entries).
 * GET  ?search=&type=&category=&limit=&offset= → summaries + total
 * GET  ?id=                                    → full entry (raw prompt)
 * GET  ?stats=1                                 → counts + categories
 * POST {id, action: "hire", name?, budgetCents?} → hire an agent template
 * POST {id, action: "attach", employeeId}        → brief an employee
 */
import {
  listLibrary,
  getEntry,
  libraryStats,
  libraryCategories,
  hireFromLibrary,
  attachToEmployee,
  type LibraryEntryType,
} from '@/lib/makos/hq/agent-library';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  if (id) {
    const entry = getEntry(id);
    if (!entry) return Response.json({ ok: false, error: 'Entry not found' }, { status: 404 });
    return Response.json({ ok: true, data: { entry } });
  }
  if (url.searchParams.get('stats')) {
    return Response.json({
      ok: true,
      data: { stats: libraryStats(), categories: libraryCategories() },
    });
  }
  const typeParam = url.searchParams.get('type');
  const type: LibraryEntryType | undefined =
    typeParam === 'agent' || typeParam === 'skill' || typeParam === 'command' ? typeParam : undefined;
  const result = listLibrary({
    search: url.searchParams.get('search') ?? undefined,
    type,
    category: url.searchParams.get('category') ?? undefined,
    limit: Number(url.searchParams.get('limit')) || 24,
    offset: Number(url.searchParams.get('offset')) || 0,
  });
  return Response.json({ ok: true, data: result });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      id?: string;
      action?: string;
      name?: string;
      employeeId?: string;
      budgetCents?: number;
    };
    if (!body.id || !body.action) {
      return Response.json({ ok: false, error: 'id and action are required' }, { status: 400 });
    }
    if (body.action === 'hire') {
      const result = await hireFromLibrary({
        id: body.id,
        nameOverride: body.name,
        budgetCents: typeof body.budgetCents === 'number' ? body.budgetCents : undefined,
      });
      return Response.json({ ok: true, data: result });
    }
    if (body.action === 'attach') {
      if (!body.employeeId) {
        return Response.json({ ok: false, error: 'employeeId is required to attach' }, { status: 400 });
      }
      const result = await attachToEmployee({ id: body.id, employeeId: body.employeeId });
      return Response.json({ ok: true, data: result });
    }
    return Response.json({ ok: false, error: 'Unknown action' }, { status: 400 });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Library action failed' },
      { status: 400 }
    );
  }
}
