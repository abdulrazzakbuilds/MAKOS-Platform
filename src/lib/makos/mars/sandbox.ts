// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mars/sandbox.ts — Sandboxed code execution (Action Plane).
// Fuses the data-plane's `chat_execution` SandboxExecutor with the the action-plane sandbox
// mandate: guarded JavaScript execution with an instrumented console, a hard
// timeout wall, no network globals, no filesystem/process/eval access.
// ═══════════════════════════════════════════════════════════════════════════

import { getMakosConfig } from '../core/config';
import type { SandboxResult } from '../core/types';

/** Globals shadowed (set to undefined) inside the sandbox. Reserved words
 *  (import/eval) are handled by the static scanner instead. */
const SHADOWED_GLOBALS = [
  'process', 'require', 'module', 'exports', 'global', 'globalThis', 'fetch',
  'Buffer', '__dirname', '__filename', 'WebAssembly', 'Worker',
  'SharedArrayBuffer', 'XMLHttpRequest', 'WebSocket', 'importScripts',
  'setInterval', 'setTimeout',
];

/** Statically denied constructs (reserved words can't be shadowed). */
const FORBIDDEN_PATTERNS: Array<[RegExp, string]> = [
  [/\bimport\s*\(/, 'dynamic import is not available'],
  [/\beval\s*\(/, 'eval is not available'],
  [/\bFunction\s*\(/, 'Function constructor is not available'],
];

export async function executeSandboxed(code: string): Promise<SandboxResult> {
  const cfg = getMakosConfig().mars;
  const logs: SandboxResult['logs'] = [];
  const started = Date.now();

  const push = (level: 'log' | 'warn' | 'error', args: unknown[]) => {
    const message = args
      .map((a) => {
        if (typeof a === 'string') return a;
        try {
          return JSON.stringify(a, null, 0) ?? String(a);
        } catch {
          return String(a);
        }
      })
      .join(' ');
    if (logs.length < 200) {
      logs.push({ level, message: message.slice(0, 2000), at: new Date().toISOString() });
    }
  };

  const sandboxedConsole = {
    log: (...args: unknown[]) => push('log', args),
    warn: (...args: unknown[]) => push('warn', args),
    error: (...args: unknown[]) => push('error', args),
    info: (...args: unknown[]) => push('log', args),
    debug: (...args: unknown[]) => push('log', args),
  };

  // Static safety scan — reject obviously dangerous constructs upfront
  const dangerous = scanForDanger(code);
  if (dangerous) {
    return {
      language: 'javascript',
      code,
      logs,
      error: `Sandbox policy violation: ${dangerous}`,
      durationMs: 0,
      timedOut: false,
    };
  }
  for (const [pattern, message] of FORBIDDEN_PATTERNS) {
    if (pattern.test(code)) {
      return {
        language: 'javascript',
        code,
        logs,
        error: `Sandbox policy violation: ${message}`,
        durationMs: 0,
        timedOut: false,
      };
    }
  }

  // Safe stdlib injection — deterministic, side-effect free helpers
  const stdlib = `
    const __range = (a, b, step) => { const out = []; step = step || 1; if (step > 0) { for (let i = a; i < b; i += step) out.push(i); } else { for (let i = a; i > b; i += step) out.push(i); } return out; };
    const __sum = (arr) => arr.reduce((a, b) => a + b, 0);
    const __avg = (arr) => arr.length ? __sum(arr) / arr.length : 0;
    const __min = (arr) => Math.min(...arr);
    const __max = (arr) => Math.max(...arr);
    const __round = (x, d) => { const f = 10 ** (d || 0); return Math.round(x * f) / f; };
    const __stats = (arr) => ({ count: arr.length, sum: __round(__sum(arr),4), avg: __round(__avg(arr),4), min: __min(arr), max: __max(arr) });
  `;

  let timedOut = false;
  let result: unknown;
  let error: string | undefined;

  // The guarded function body — `arguments.callee` blocked via strict mode
  const wrapped = `"use strict";\n${stdlib}\nreturn (async () => {\n${code}\n})();`;

  try {
    // Time-box via Promise.race + watchdog (hard 5s wall by default).
    // Shadowing: each blocked global becomes an undefined parameter.
    const executor = new Function(
      'console',
      ...SHADOWED_GLOBALS,
      wrapped
    );
    const execution = Promise.race([
      executor(sandboxedConsole),
      new Promise((_resolve, reject) => {
        setTimeout(() => {
          timedOut = true;
          reject(new Error(`Execution exceeded the ${cfg.sandboxTimeoutMs}ms hard timeout.`));
        }, cfg.sandboxTimeoutMs);
      }),
    ]);
    result = await execution;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    if (!error.startsWith('Execution exceeded') && !(err instanceof SyntaxError)) {
      push('error', [error]);
    }
  }

  return {
    language: 'javascript',
    code,
    logs,
    result: sanitize(result),
    error: error && !timedOut ? error : timedOut ? error : undefined,
    durationMs: Date.now() - started,
    timedOut,
  };
}

function scanForDanger(code: string): string | null {
  const patterns: Array<[RegExp, string]> = [
    [/require\s*\(/, 'require() is not available'],
    [/process\./, 'process access is not available'],
    [/fetch\s*\(/, 'network access (fetch) is not available'],
    [/WebSocket|XMLHttpRequest/, 'network APIs are not available'],
    [/node:|child_process/, 'node builtins are not available'],
    [/globalThis\s*\[|global\s*\[/, 'global access is not available'],
    [/while\s*\(\s*(true|1)\s*\)/, 'infinite loop pattern detected'],
  ];
  for (const [re, message] of patterns) {
    if (re.test(code)) return message;
  }
  return null;
}

function sanitize(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    const json = JSON.stringify(value);
    if (json === undefined) return String(value);
    if (json.length > 8000) return { truncated: true, preview: json.slice(0, 8000) };
    return value;
  } catch {
    return String(value);
  }
}
