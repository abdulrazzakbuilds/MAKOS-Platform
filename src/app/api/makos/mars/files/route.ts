// MAKOS mars/files - Jailed file operations + listing.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { marsEngine } from '@/lib/makos/mars/engine';
import type { FileOp } from '@/lib/makos/mars/filesystem';

export async function GET(req: NextRequest) {
  return withMakos(req, async () => {
    const result = await marsEngine.list('/');
    return { entries: result.entries ?? [] };
  });
}

export async function POST(req: NextRequest) {
  const body = await readJson<{
    op?: FileOp;
    path?: string;
    content?: string;
    destination?: string;
  }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.op) throw new Error('Provide op (list/read/write/append/delete/move/copy/mkdir).');
    const result = await marsEngine.file({
      op: body.op,
      path: body.path ?? '/',
      content: body.content,
      destination: body.destination,
      workspaceId: ctx.workspaceId,
    });
    return result;
  });
}

export const dynamic = 'force-dynamic';
