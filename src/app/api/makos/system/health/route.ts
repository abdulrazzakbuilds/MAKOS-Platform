// MAKOS system/health — Kernel metrics + plane health dashboard feed.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos } from '@/lib/makos/api-helpers';
import { coreEngine } from '@/lib/makos/core/engine';
import { MESH_EDGES } from '@/lib/makos/core/mesh';
import { MCP_TOOLS } from '@/lib/makos/core/mcp-host';
import { VECTOR_PROVIDERS } from '@/lib/makos/venus/vectorstore';

export async function GET(req: NextRequest) {
  return withMakos(req, async () => {
    const metrics = await coreEngine.metrics();
    return {
      ...metrics,
      meshEdges: MESH_EDGES,
      mcpTools: MCP_TOOLS.map((t) => ({
        name: t.name,
        plane: t.plane,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
      vectorProviders: VECTOR_PROVIDERS,
    };
  });
}

export const dynamic = 'force-dynamic';
