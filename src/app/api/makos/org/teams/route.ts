/**
 * Organization Core API — teams.
 * POST → create a team inside a department
 */
import { createTeam } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { departmentId?: string; name?: string };
    if (!body.departmentId || !body.name?.trim()) return Response.json({ ok: false, error: 'Fields "departmentId" and "name" are required' }, { status: 400 });
    const team = await createTeam(acting.companyId, String(body.departmentId), String(body.name));
    return Response.json({ ok: true, data: team });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
