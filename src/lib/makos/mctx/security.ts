// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — security gate: secret scanning, path safety, resource limits.
// Exact port of the reference security.py. The gate is intentionally
// conservative: a blocked source is reported as BLOCKED with a reason and
// never indexed. Secret patterns are high-precision structural signatures —
// a net, not a guarantee.
// ═══════════════════════════════════════════════════════════════════════════
import * as path from 'path';
import * as fs from 'fs';

/** Files that are credentials by name. */
export const CREDENTIAL_FILENAMES = new Set([
  '.env', '.env.local', '.env.production', '.env.development',
  'id_rsa', 'id_ecdsa', 'id_ed25519', 'id_dsa',
  '.npmrc', '.pypirc', '.netrc', '.htpasswd', 'credentials.json',
  'secrets.yaml', 'secrets.yml', 'secrets.json',
]);

export const CREDENTIAL_EXTENSIONS = new Set([
  '.pem', '.key', '.p12', '.pfx', '.kdbx', '.keystore',
]);

export const DEFAULT_IGNORE_PATTERNS = [
  '.git/', '.hg/', '.svn/', 'node_modules/', '__pycache__/', '.venv/', 'venv/',
  '.mypy_cache/', '.pytest_cache/', '.DS_Store', '*.pyc', '*.mctx', '*.mctx-wal', '*.mctx-shm',
];

interface SecretPattern {
  name: string;
  regex: RegExp;
  /** Node RegExp has no byte mode; operate on latin1-decoded text (equivalent for ASCII patterns). */
}

const SECRET_PATTERNS: SecretPattern[] = [
  { name: 'private_key_block', regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'aws_access_key_id', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'aws_secret_access_key', regex: /aws.{0,20}secret.{0,20}['"=:\s][A-Za-z0-9/+=]{35,80}/i },
  { name: 'github_token', regex: /\bgh[pousr]_[A-Za-z0-9]{30,255}\b/ },
  { name: 'gitlab_token', regex: /\bglpat-[A-Za-z0-9_\-]{20,255}\b/ },
  { name: 'slack_token', regex: /\bxox[baprs]-[A-Za-z0-9\-]{10,255}\b/ },
  { name: 'google_api_key', regex: /\bAIza[0-9A-Za-z_\-]{35}\b/ },
  {
    name: 'jwt',
    regex: /\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{5,}\b/,
  },
  {
    name: 'generic_assignment',
    regex:
      /^(password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key|client[_-]?secret)\s*[:=]\s*\S.{7,}\s*$/im,
  },
];

/** Patterns that indicate real credential *material* — a match blocks the file. */
const BLOCKING_PATTERNS = new Set([
  'private_key_block', 'aws_access_key_id', 'github_token', 'gitlab_token',
  'slack_token', 'google_api_key', 'jwt',
]);

/** Key names inside structured files whose *values* are redacted (not blocked). */
const SENSITIVE_KEY_RE =
  /(?:^|[_\-.])(password|passwd|secret|token|api[_-]?key|private[_-]?key|client[_-]?secret|credentials?)(?:$|[_\-.])/i;

export interface GateResult {
  allowed: boolean;
  reason?: string;
  reasonCode?: string;
  findings: Array<{ pattern: string; offset: number; blocking: boolean }>;
}

export interface SecurityPolicy {
  maxFileBytes: number;
  blockSecretFiles: boolean;
  redactSensitiveValues: boolean;
  allowSymlinksOutsideRoot: boolean;
}

export const DEFAULT_POLICY: SecurityPolicy = {
  maxFileBytes: 10 * 1024 * 1024, // 10 MiB per source
  blockSecretFiles: true,
  redactSensitiveValues: true,
  allowSymlinksOutsideRoot: false,
};

/** Path-level checks before any bytes are read. */
export function checkPath(filePath: string, root: string, policy: SecurityPolicy = DEFAULT_POLICY): GateResult {
  const ok: GateResult = { allowed: true, findings: [] };
  const deny = (reason: string, reasonCode: string): GateResult => ({
    allowed: false, reason, reasonCode, findings: [],
  });
  let resolved: string;
  try {
    resolved = fs.realpathSync(path.resolve(filePath));
  } catch {
    return deny(`unresolvable path: ${filePath}`, 'path_error');
  }
  const rootResolved = fs.realpathSync(path.resolve(root));
  if (!policy.allowSymlinksOutsideRoot) {
    const rel = path.relative(rootResolved, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return deny('symlink or path escapes workspace root', 'path_escape');
    }
  }
  const name = path.basename(resolved).toLowerCase();
  if (policy.blockSecretFiles) {
    if (CREDENTIAL_FILENAMES.has(name)) {
      return deny(`credential file by name: ${name}`, 'secret_filename');
    }
    const ext = path.extname(resolved).toLowerCase();
    if (CREDENTIAL_EXTENSIONS.has(ext)) {
      return deny(`credential file by extension: ${ext}`, 'secret_extension');
    }
  }
  let size = 0;
  try {
    size = fs.statSync(resolved).size;
  } catch {
    return deny(`stat failed: ${resolved}`, 'path_error');
  }
  if (size > policy.maxFileBytes) {
    return deny(`file exceeds size limit (${size} > ${policy.maxFileBytes} bytes)`, 'size_limit');
  }
  return ok;
}

/** Content-level secret scan. Findings never contain the matched text itself. */
export function scanText(text: string): Array<{ pattern: string; offset: number; blocking: boolean }> {
  const findings: Array<{ pattern: string; offset: number; blocking: boolean }> = [];
  for (const { name, regex } of SECRET_PATTERNS) {
    for (const m of text.matchAll(regex.global ? regex : new RegExp(regex.source, regex.flags + 'g'))) {
      findings.push({
        pattern: name,
        offset: m.index ?? 0,
        blocking: BLOCKING_PATTERNS.has(name),
      });
    }
  }
  return findings;
}

export function hasBlockingFinding(findings: Array<{ blocking: boolean }>): boolean {
  return findings.some((f) => f.blocking);
}

export function shouldRedactKey(key: string, policy: SecurityPolicy = DEFAULT_POLICY): boolean {
  return policy.redactSensitiveValues && SENSITIVE_KEY_RE.test(key);
}

/** In-memory descriptor gate (used by the MAKOS corpus sync — no filesystem). */
export function gateDescriptor(
  displayName: string,
  text: string,
  sizeBytes: number,
  policy: SecurityPolicy = DEFAULT_POLICY
): GateResult {
  const name = displayName.toLowerCase();
  const base = name.split('/').pop() ?? name;
  if (policy.blockSecretFiles) {
    if (CREDENTIAL_FILENAMES.has(base)) {
      return { allowed: false, reason: `credential file by name: ${base}`, reasonCode: 'secret_filename', findings: [] };
    }
    if (/^\.env([.\-].+)?$/.test(base)) {
      return { allowed: false, reason: `credential file by name: ${base}`, reasonCode: 'secret_filename', findings: [] };
    }
    const ext = base.includes('.') ? `.${base.split('.').pop()}` : '';
    if (CREDENTIAL_EXTENSIONS.has(ext)) {
      return { allowed: false, reason: `credential file by extension: ${ext}`, reasonCode: 'secret_extension', findings: [] };
    }
  }
  if (sizeBytes > policy.maxFileBytes) {
    return { allowed: false, reason: `source exceeds size limit (${sizeBytes} bytes)`, reasonCode: 'size_limit', findings: [] };
  }
  const findings = scanText(text);
  if (hasBlockingFinding(findings)) {
    return { allowed: false, reason: 'blocking secret material detected', reasonCode: 'secret_material', findings };
  }
  return { allowed: true, findings };
}
