/**
 * Organization Core API - organization data provider connections.
 * GET  → list connections (secrets never returned)
 * POST → register a connection (policy-gated: provider.manage)
 */
import { createConnection, listConnections } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const acting = await getActingEmployee(request);
  const data = await listConnections(acting.companyId);
  return Response.json({ ok: true, data });
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      kind?: string; name?: string; departmentId?: string | null; host?: string; port?: number;
      database?: string; username?: string; password?: string; file?: string; uri?: string;
      ssl?: boolean; description?: string; classification?: string; readOnly?: boolean;
    };
    if (!body.kind || !body.name?.trim()) return Response.json({ ok: false, error: 'Fields "kind" and "name" are required' }, { status: 400 });
    const conn = await createConnection(acting.companyId, acting.employeeId, {
      kind: body.kind as never,
      name: String(body.name),
      departmentId: body.departmentId ?? null,
      host: body.host,
      port: body.port,
      database: body.database,
      username: body.username,
      password: body.password,
      file: body.file,
      uri: body.uri,
      ssl: body.ssl,
      description: body.description,
      classification: body.classification,
      readOnly: body.readOnly,
    });
    return Response.json({ ok: true, data: conn });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
