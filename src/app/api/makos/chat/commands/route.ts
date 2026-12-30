// MAKOS chat/commands — Slash command registry for the UI autocomplete.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos } from '@/lib/makos/api-helpers';
import { SLASH_COMMANDS } from '@/lib/makos/core/commands';

export async function GET(req: NextRequest) {
  return withMakos(req, async () =>
    SLASH_COMMANDS.map((c) => ({
      command: c.command,
      description: c.description,
      args: c.args,
      plane: c.plane,
      capability: c.capability,
      glyph: c.glyph,
    }))
  );
}

export const dynamic = 'force-dynamic';
