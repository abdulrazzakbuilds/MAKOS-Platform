// MAKOS mars/browser - Browser navigation + link following.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { marsEngine } from '@/lib/makos/mars/engine';
import type { BrowserState } from '@/lib/makos/core/types';

export async function POST(req: NextRequest) {
  const body = await readJson<{ url?: string; action?: 'navigate' | 'click'; state?: BrowserState; selector?: string }>(req);
  return withMakos(req, async (ctx) => {
    if (body.action === 'click' && body.state) {
      if (!body.selector) throw new Error('Provide a selector to click.');
      return marsEngine.browserClick({ state: body.state, selector: body.selector, workspaceId: ctx.workspaceId });
    }
    if (!body.url?.trim()) throw new Error('Provide a URL.');
    return marsEngine.browserNavigate({ url: body.url, workspaceId: ctx.workspaceId });
  });
}

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
