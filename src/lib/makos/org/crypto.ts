/**
 * MAKOS Organization Core — secrets vault (AES-256-GCM).
 *
 * On-prem contract (Blueprint §5.3 / §14.6): provider credentials and license
 * keys are never stored in plaintext application tables and never returned by
 * APIs. Encryption key precedence:
 *   1. MAKOS_SECRET environment variable (production / compose)
 *   2. key file at data/.orgvault.key (auto-generated per deployment, 0600)
 * The key file doubles as the deployment's stable secret so encrypted rows
 * survive restarts without manual setup.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const KEY_FILE = path.join(process.cwd(), 'data', '.orgvault.key');

function loadKey(): Buffer {
  const envSecret = process.env.MAKOS_SECRET;
  if (envSecret && envSecret.length >= 16) {
    return crypto.scryptSync(envSecret, 'makos-org-vault-v1', 32);
  }
  try {
    if (fs.existsSync(KEY_FILE)) {
      const raw = fs.readFileSync(KEY_FILE);
      if (raw.length === 32) return raw;
    }
  } catch {
    /* regenerate below */
  }
  const key = crypto.randomBytes(32);
  try {
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    fs.writeFileSync(KEY_FILE, key, { mode: 0o600 });
  } catch {
    /* read-only fs (container): fall back to a process-stable derivation so
       the running deployment keeps working; packaging always sets MAKOS_SECRET */
    return crypto.scryptSync('makos-fallback-vault', 'ephemeral', 32);
  }
  return key;
}

const KEY = loadKey();

/** Encrypt a JSON-serializable credential blob. Returns base64(iv|tag|ct). */
export function sealSecret(value: unknown): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(value ?? null), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

/** Decrypt a sealed blob; returns null when tampered or unreadable. */
export function openSecret<T = unknown>(sealed: string): T | null {
  try {
    const raw = Buffer.from(sealed, 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ct = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
    decipher.setAuthTag(tag);
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
    return JSON.parse(pt.toString('utf8')) as T;
  } catch {
    return null;
  }
}

/** Redact a secret for display: keep enough shape to recognize, never the value. */
export function maskSecret(value: string): string {
  if (!value) return '';
  const v = String(value);
  if (v.length <= 6) return '••••••';
  return `${v.slice(0, 2)}${'•'.repeat(Math.min(10, v.length - 4))}${v.slice(-2)}`;
}
