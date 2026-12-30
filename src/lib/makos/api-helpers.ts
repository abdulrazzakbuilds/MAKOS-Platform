// ═══════════════════════════════════════════════════════════════════════════
// MAKOS api-helpers.ts — Shared API plumbing for the unified surface.
// Boot guarantee, error envelope, rate limiting, workspace resolution —
// the merged equivalent of the data-plane's API server + the knowledge-plane middleware.
// ═══════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { ensureBooted } from './bootstrap';
import {
  audit, rateLimit,
  authenticateApiKey, bumpApiKeyLastUsed, resolveRequiredScope,
} from './core/security';

export interface ApiContext {
  workspaceId: string;
  workspaceSlug: string;
  datasourceId: string | null;
  /** Present when the request authenticated via an API-key Bearer token. */
  authKey?: { keyId: string; userId: string; prefix: string; scopes: string[] };
}

/** Wrap a handler with boot + rate limit + optional Bearer auth + error envelope.
 *
 * Authentication model (the knowledge-plane + the orchestration-plane api_keys DNA):
 *  - No Authorization header → the interactive browser session runs as the
 *    demo principal (single-tenant bootstrap user). This is how the SPA calls.
 *  - `Authorization: Bearer makos_…` → the key MUST be valid (unrevoked) and
 *    carry the scope the route demands (resolveRequiredScope). Denials are
 *    audited as `apikey.auth.denied`; successes bump lastUsedAt (throttled).
 */
export async function withMakos<T>(
  req: NextRequest,
  handler: (ctx: ApiContext) => Promise<T>
): Promise<NextResponse> {
  try {
    const ip = req.headers.get('x-forwarded-for') ?? 'local';
    if (!rateLimit(`api:${ip}`, 120, 4)) {
      return NextResponse.json(
        { ok: false, error: 'Rate limit exceeded — slow down.' },
        { status: 429 }
      );
    }

    // Optional API-key Bearer authentication (programmatic surface).
    let authKey: ApiContext['authKey'];
    const authHeader = req.headers.get('authorization');
    if (authHeader) {
      const raw = authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : authHeader.trim();
      if (!raw) {
        return NextResponse.json(
          { ok: false, error: 'Empty Bearer token.' },
          { status: 401 }
        );
      }
      const requiredScope = resolveRequiredScope(req.nextUrl.pathname, req.method);
      const auth = await authenticateApiKey(raw, requiredScope);
      if (!auth.ok) {
        return NextResponse.json(
          { ok: false, error: auth.error ?? 'Authentication failed.' },
          { status: auth.status }
        );
      }
      authKey = {
        keyId: auth.keyId!,
        userId: auth.userId!,
        prefix: auth.prefix ?? '',
        scopes: auth.scopes ?? [],
      };
      void bumpApiKeyLastUsed(auth.keyId!);
    }

    const boot = await ensureBooted();
    const data = await handler({
      workspaceId: boot.workspaceId,
      workspaceSlug: boot.workspaceSlug,
      datasourceId: boot.datasourceId,
      authKey,
    });
    return NextResponse.json({ ok: true, data });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await audit({ action: 'api.error', status: 'error', details: { message: message.slice(0, 500) } });
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}

/** Parse a JSON body safely. */
export async function readJson<T = Record<string, unknown>>(req: NextRequest): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

/** SSE stream helper for chat / workflow progress. */
export function sseStream(): {
  response: NextResponse;
  send: (event: string, data: unknown) => void;
  close: () => void;
} {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const send = (event: string, data: unknown) => {
    if (!controller) return;
    try {
      controller.enqueue(
        encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      );
    } catch {
      /* client gone */
    }
  };
  const close = () => {
    try {
      controller?.close();
    } catch {
      /* already closed */
    }
  };
  return {
    response: new NextResponse(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      },
    }),
    send,
    close,
  };
}
