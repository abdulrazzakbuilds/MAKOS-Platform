/**
 * Exact decimal arithmetic for authoritative money/business math.
 * PRD §6.3: never binary floating point for authoritative calculations.
 * All values are handled as scaled integers via BigInt at 10^SCALE.
 */

const SCALE = 8; // 8 decimal digits of exact scale is ample for business math.
const F = 10n ** BigInt(SCALE);

/** Parse a decimal/integer string into scaled BigInt. Null when not numeric. */
export function parseDecimal(s: string): bigint | null {
  const t = String(s).trim().replace(/,/g, '');
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) return null;
  const sign = m[1] === '-' ? -1n : 1n;
  const int = BigInt(m[2]);
  const frac = (m[3] ?? '').padEnd(SCALE, '0').slice(0, SCALE);
  return sign * (int * F + BigInt(frac || '0'));
}

/** Compare two decimal strings exactly: -1 | 0 | 1 | null (unparseable). */
export function compareDecimalStrings(a: string, b: string): number | null {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  if (x === null || y === null) return null;
  return x < y ? -1 : x > y ? 1 : 0;
}

export function addDecimals(a: string, b: string): string | null {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  if (x === null || y === null) return null;
  return formatScaled(x + y);
}

export function subDecimals(a: string, b: string): string | null {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  if (x === null || y === null) return null;
  return formatScaled(x - y);
}

export function mulDecimals(a: string, b: string): string | null {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  if (x === null || y === null) return null;
  return formatScaled((x * y) / F);
}

/** Bounded division: truncates at SCALE digits (no infinite recursion). */
export function divDecimals(a: string, b: string): string | null {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  if (x === null || y === null || y === 0n) return null;
  return formatScaled((x * F) / y);
}

function formatScaled(v: bigint): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const int = abs / F;
  const frac = (abs % F).toString().padStart(SCALE, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${int.toString()}${frac ? `.${frac}` : ''}`;
}

/** Ratio a/b in basis points (integer) - deterministic for policy math. */
export function ratioBps(part: string, whole: string): number | null {
  const x = parseDecimal(part);
  const y = parseDecimal(whole);
  if (x === null || y === null || y === 0n) return null;
  return Number((x * 10000n) / y) / 100;
}
