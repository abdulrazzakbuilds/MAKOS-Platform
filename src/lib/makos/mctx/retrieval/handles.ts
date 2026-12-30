// ═══════════════════════════════════════════════════════════════════════════
// MCTX expansion handles — HMAC-SHA256-signed, expiring integrity tokens
// binding {contextId, artifactId, generationId, query, visibility set,
// chunk ids, expiry}. Signed with the artifact-local handle_secret.
//
// Handles are integrity tokens, NOT authorization: every expansion re-applies
// the caller's CURRENT visibility policy (SECURITY.md invariant).
// ═══════════════════════════════════════════════════════════════════════════
import { createHmac, timingSafeEqual } from 'crypto';
import { MctxError } from '../constants';

export const HANDLE_TTL_SECONDS = 3600; // 1 hour default

export interface HandlePayload {
  contextId: string;
  artifactId: string;
  generationId: string;
  query: string;
  queryFingerprint: string;
  visibility: string[];
  chunkIds: string[];
  expiresAt: number; // epoch seconds
}

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Buffer {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

export function signHandle(payload: HandlePayload, secret: string): string {
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = b64url(createHmac('sha256', secret).update(body).digest());
  return `${body}.${sig}`;
}

export function verifyHandle(
  handle: string,
  secret: string,
  opts: { now?: number } = {}
): HandlePayload {
  const dot = handle.lastIndexOf('.');
  if (dot === -1) throw new MctxError('MCTX_INVALID_HANDLE', 'malformed handle');
  const body = handle.slice(0, dot);
  const sig = handle.slice(dot + 1);
  const expected = createHmac('sha256', secret).update(body).digest();
  const got = fromB64url(sig);
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) {
    throw new MctxError('MCTX_INVALID_HANDLE', 'handle signature mismatch');
  }
  let payload: HandlePayload;
  try {
    payload = JSON.parse(fromB64url(body).toString('utf8')) as HandlePayload;
  } catch {
    throw new MctxError('MCTX_INVALID_HANDLE', 'handle payload is not valid JSON');
  }
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (payload.expiresAt < now) {
    throw new MctxError('MCTX_STALE_HANDLE', `handle expired at ${new Date(payload.expiresAt * 1000).toISOString()}`, {
      expiresAt: payload.expiresAt,
    });
  }
  return payload;
}
