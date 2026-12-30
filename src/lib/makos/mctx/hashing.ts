// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — deterministic hashing helpers (port of reference hashing.py).
// All content hashes are SHA-256 over exact bytes. Canonical JSON is used
// when hashing structured data so the same logical value always produces
// the same hash regardless of key ordering.
// ═══════════════════════════════════════════════════════════════════════════
import { createHash, randomUUID } from 'crypto';

export function sha256Bytes(data: Buffer | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

/** Serialize a value deterministically (sorted keys, no whitespace). */
export function canonicalJson(value: unknown): string {
  const seen = new Set<unknown>();
  const walk = (v: unknown): unknown => {
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      if (typeof v === 'number' && !Number.isFinite(v)) {
        throw new Error('canonicalJson: non-finite numbers are not allowed');
      }
      return v;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (typeof v === 'object' && v !== null) {
      if (seen.has(v)) throw new Error('canonicalJson: cyclic structure');
      seen.add(v);
      const obj = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(obj).sort()) out[key] = walk(obj[key]);
      return out;
    }
    return null;
  };
  return JSON.stringify(walk(value));
}

export function sha256Canonical(value: unknown): string {
  return sha256Text(canonicalJson(value));
}

/** Hash a sequence of strings with a NUL separator (ambiguity-proof). */
export function sha256HexDigestOfParts(...parts: string[]): string {
  const h = createHash('sha256');
  for (const part of parts) {
    h.update(Buffer.from(part, 'utf8'));
    h.update(Buffer.from('\x00', 'utf8'));
  }
  return h.digest('hex');
}

export function randomHex32(): string {
  return randomUUID().replace(/-/g, '');
}
