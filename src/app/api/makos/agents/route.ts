/**
 * MAKOS API — GET /api/makos/agents → AgentDefinition[]
 */
import { AGENTS } from '@/lib/makos/agents/registry';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  return Response.json(AGENTS);
}
