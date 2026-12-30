// MAKOS mars/organize - Intelligent file organizer.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos } from '@/lib/makos/api-helpers';
import { marsEngine } from '@/lib/makos/mars/engine';

export async function POST(req: NextRequest) {
  return withMakos(req, async (ctx) => marsEngine.organize({ workspaceId: ctx.workspaceId }));
}

export const dynamic = 'force-dynamic';
