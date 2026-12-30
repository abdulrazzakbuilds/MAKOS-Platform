// MAKOS system/events - Recent kernel events (live activity feed).
import { NextRequest, NextResponse } from 'next/server';
import { withMakos } from '@/lib/makos/api-helpers';
import { kernelBus } from '@/lib/makos/core/events';

export async function GET(req: NextRequest) {
  return withMakos(req, async () => ({
    events: kernelBus.recent(60),
    processed: kernelBus.processed,
  }));
}

export const dynamic = 'force-dynamic';
