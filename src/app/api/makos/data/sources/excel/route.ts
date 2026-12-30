/**
 * MAKOS API - POST /api/makos/data/sources/excel
 * Body {name, fileBase64, sheet?} → DataSource (201). Delegates to
 * registerSource with type 'excel' - the workbook is parsed and every sheet
 * (up to 3) is materialized as a live, queryable table.
 */
import { registerSource } from '@/lib/makos/mercury/connectors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name : '';
  const fileBase64 = typeof body.fileBase64 === 'string' ? body.fileBase64 : '';
  const sheet = typeof body.sheet === 'string' ? body.sheet : undefined;

  if (!name.trim()) {
    return Response.json({ error: 'Field "name" is required' }, { status: 400 });
  }
  if (!fileBase64.trim()) {
    return Response.json(
      { error: 'Field "fileBase64" is required (base64 or data URL of the workbook)' },
      { status: 400 }
    );
  }

  try {
    const config: Record<string, string> = { fileBase64 };
    if (sheet && sheet.trim() !== '') config.sheet = sheet;
    const source = await registerSource(name, 'excel', config);
    return Response.json(source, { status: 201 });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Excel ingestion failed' },
      { status: 400 }
    );
  }
}
