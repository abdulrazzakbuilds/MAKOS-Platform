// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mcp — The MCP host endpoint (JSON-RPC 2.0 over HTTP).
// External agents (Claude Desktop, IDEs) drive the whole organism through
// tools/list + tools/call.
// ═══════════════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { handleMcpRpc } from '@/lib/makos/core/mcp-host';
import { ensureBooted } from '@/lib/makos/bootstrap';

export async function POST(req: NextRequest) {
  await ensureBooted();
  const body = await req.json().catch(() => ({}));
  const result = await handleMcpRpc(body);
  return NextResponse.json(result);
}

export async function GET(req: NextRequest) {
  return NextResponse.json({
    ok: true,
    data: {
      protocol: 'JSON-RPC 2.0 (MCP over HTTP)',
      methods: ['initialize', 'tools/list', 'tools/call', 'ping'],
      hint: 'POST {"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    },
  });
}

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
