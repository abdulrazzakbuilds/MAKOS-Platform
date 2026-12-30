/**
 * MAKOS API - GET /api/makos/system → SystemStatus
 */
import { getSystemStatus } from '@/lib/makos/core/kernel';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const status = await getSystemStatus();
    return Response.json(status);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'System status unavailable' },
      { status: 500 }
    );
  }
}
