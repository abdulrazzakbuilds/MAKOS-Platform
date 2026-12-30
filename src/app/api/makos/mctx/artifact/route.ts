/**
 * MAKOS MCTX API - GET /api/makos/mctx/artifact
 *
 * Download the compiled `.mctx` artifact (the portable community format - a
 * standard SQLite database with application_id 1296258136, openable by any
 * MCTX-compatible reader). Gated by the MCTX_PORTABLE_EXPORT flag.
 */
import * as fs from 'fs';
import { artifactFilePath, portableExportEnabled } from '@/lib/makos/mctx/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    if (!portableExportEnabled()) {
      return Response.json(
        { ok: false, error: 'Portable artifact export is disabled (MCTX_PORTABLE_EXPORT=false).' },
        { status: 403 }
      );
    }
    const filePath = artifactFilePath();
    if (!fs.existsSync(filePath)) {
      return Response.json(
        { ok: false, error: 'Artifact not compiled yet - run a compile first.' },
        { status: 404 }
      );
    }
    // Checkpoint WAL into the main file so the download is self-contained.
    const { getArtifact } = await import('@/lib/makos/mctx/service');
    try {
      const { db } = getArtifact();
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      /* checkpoint best-effort */
    }
    const buffer = fs.readFileSync(filePath);
    return new Response(new Uint8Array(buffer), {
      headers: {
        'content-type': 'application/vnd.makos.mctx+sqlite3',
        'content-disposition': 'attachment; filename="makos.mctx"',
        'content-length': String(buffer.length),
      },
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'MCTX artifact download failed' },
      { status: 500 }
    );
  }
}
