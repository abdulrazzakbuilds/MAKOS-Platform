/**
 * MAKOS AI HQ API — employees.
 * GET  /api/makos/hq/employees → list the org
 * POST /api/makos/hq/employees → hire (from an adapter or fully custom)
 */
import { db } from '@/lib/db';
import { adapterMeta } from '@/lib/makos/hq/adapters';
import { employeeView } from '@/lib/makos/hq/queries';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const employees = await db.hqEmployee.findMany({
    orderBy: { createdAt: 'asc' },
    include: { manager: { select: { name: true } } },
  });
  return Response.json({
    ok: true,
    data: employees.map((e) =>
      employeeView(
        {
          id: e.id, name: e.name, title: e.title, adapter: e.adapter, model: e.model,
          persona: e.persona, avatarColor: e.avatarColor, status: e.status,
          managerId: e.managerId, skillsJson: e.skillsJson, permissionsJson: e.permissionsJson,
          budgetCents: e.budgetCents, spentCents: e.spentCents, tokensUsed: e.tokensUsed,
          tasksDone: e.tasksDone, tasksFailed: e.tasksFailed, connectionId: e.connectionId,
          createdAt: e.createdAt,
        },
        e.manager?.name ?? null
      )
    ),
  });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const adapter = typeof body.adapter === 'string' ? body.adapter : 'zai';
  if (!name) return Response.json({ ok: false, error: 'Field "name" is required' }, { status: 400 });

  const meta = adapterMeta(adapter);
  const str = (k: string, fallback: string) =>
    typeof body[k] === 'string' && (body[k] as string).trim() ? (body[k] as string).trim() : fallback;

  try {
    const employee = await db.hqEmployee.create({
      data: {
        name,
        title: str('title', meta.defaultTitle),
        adapter,
        model: str('model', meta.model),
        persona: str('persona', meta.defaultPersona),
        avatarColor: str('avatarColor', meta.color),
        status: 'active',
        skillsJson: JSON.stringify(meta.defaultSkills),
        budgetCents: typeof body.budgetCents === 'number' ? body.budgetCents : 10000,
      },
      include: { manager: { select: { name: true } } },
    });

    await db.hqActivity.create({
      data: {
        kind: 'hire',
        actor: 'operator',
        color: employee.avatarColor,
        message: `Hired ${employee.name} as ${employee.title} (${meta.label}).`,
      },
    });

    return Response.json({
      ok: true,
      data: employeeView(
        {
          id: employee.id, name: employee.name, title: employee.title, adapter: employee.adapter,
          model: employee.model, persona: employee.persona, avatarColor: employee.avatarColor,
          status: employee.status, managerId: employee.managerId, skillsJson: employee.skillsJson,
          permissionsJson: employee.permissionsJson, budgetCents: employee.budgetCents,
          spentCents: employee.spentCents, tokensUsed: employee.tokensUsed,
          tasksDone: employee.tasksDone, tasksFailed: employee.tasksFailed,
          connectionId: employee.connectionId, createdAt: employee.createdAt,
        },
        employee.manager?.name ?? null
      ),
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Hire failed' },
      { status: 500 }
    );
  }
}
