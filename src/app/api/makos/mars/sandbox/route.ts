// MAKOS mars/sandbox - Guarded JavaScript execution.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { marsEngine } from '@/lib/makos/mars/engine';

export async function POST(req: NextRequest) {
  const body = await readJson<{ code?: string }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.code?.trim()) throw new Error('Provide code to execute.');
    return marsEngine.sandbox({ code: body.code, workspaceId: ctx.workspaceId });
  });
}

export const dynamic = 'force-dynamic';
