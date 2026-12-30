// MAKOS mars/perceive — VLM perception of uploaded screenshots.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { marsEngine } from '@/lib/makos/mars/engine';

export async function POST(req: NextRequest) {
  const body = await readJson<{ base64?: string; mimeType?: string; question?: string }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.base64) throw new Error('Provide base64 image data.');
    return marsEngine.perceive({
      base64: body.base64,
      mimeType: body.mimeType,
      question: body.question,
      workspaceId: ctx.workspaceId,
    });
  });
}

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
