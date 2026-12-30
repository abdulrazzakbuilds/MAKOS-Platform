// MAKOS mars/generate - Document / website / spreadsheet generation.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { marsEngine } from '@/lib/makos/mars/engine';

export async function POST(req: NextRequest) {
  const body = await readJson<{
    brief?: string;
    kind?: 'report' | 'document' | 'website';
    title?: string;
    columns?: string[];
    rows?: Array<Array<string | number | null>>;
  }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.brief?.trim() && !body.columns) throw new Error('Provide a generation brief.');
    if (body.columns && body.rows) {
      return marsEngine.spreadsheet({ title: body.title ?? 'Spreadsheet', columns: body.columns, rows: body.rows });
    }
    return marsEngine.generate({
      brief: body.brief ?? '',
      kind: body.kind ?? 'report',
      title: body.title,
      workspaceId: ctx.workspaceId,
    });
  });
}

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
