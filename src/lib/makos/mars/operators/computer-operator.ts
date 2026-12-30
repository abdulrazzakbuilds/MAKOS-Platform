/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Mars — Computer Operator (v0.9, UI-TARS-desktop merger).
 *
 * The local-operator half of bytedance/UI-TARS-desktop: precise, real
 * control over the machine MAKOS runs on. Where UI-TARS drives a desktop
 * with screenshots + mouse/keyboard through a VLM, the local operator
 * exposes the same capability set through deterministic system
 * interfaces — which is exactly the TARS "local operator" design:
 *
 *   - SYSTEM SNAPSHOT  real CPU / memory / disk / load / uptime
 *   - PROCESS LIST     what is running right now (pattern-filtered)
 *   - PROCESS SIGNAL   terminate or signal a process (guarded)
 *   - LAUNCH APP       start a detached application (guarded)
 *   - FILE TREE        walk the workspace volume
 *
 * On a host with a display, the GUI lane (screenshot + visual grounding)
 * escalates through the vision gateway; here the deterministic lane runs
 * everything the sandbox exposes. Private + secure: fully local.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import os from 'node:os';
import { exec } from 'node:child_process';
import { spawn } from 'node:child_process';
import { fileOperation } from '../filesystem';

const HOME = process.env.MAKOS_HOME ?? process.cwd();

export interface SystemSnapshot {
  host: string;
  platform: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  loadAvg: string;
  memTotalMb: number;
  memFreeMb: number;
  memUsedPct: number;
  diskFreeGb: number | null;
  diskTotalGb: number | null;
  uptimeHours: number;
  nodeVersion: string;
  processes: number;
  timestamp: string;
}

/** SYSTEM SNAPSHOT — real machine telemetry. */
export async function systemSnapshot(): Promise<SystemSnapshot> {
  const load = os.loadavg();
  const total = os.totalmem() / 1024 / 1024;
  const free = os.freemem() / 1024 / 1024;
  const procs = await new Promise<number>((resolve) => {
    exec('ps aux | wc -l', { timeout: 5000 }, (_e, stdout) =>
      resolve(Math.max(0, Number(stdout?.trim() ?? 0) - 1))
    );
  });
  const disk = await diskFree();
  return {
    host: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    arch: os.arch(),
    cpuModel: os.cpus()[0]?.model?.slice(0, 48) ?? 'unknown',
    cpuCores: os.cpus().length,
    loadAvg: load.map((l) => l.toFixed(2)).join(' '),
    memTotalMb: Math.round(total),
    memFreeMb: Math.round(free),
    memUsedPct: Math.round((1 - free / total) * 100),
    diskFreeGb: disk.freeGb,
    diskTotalGb: disk.totalGb,
    uptimeHours: Math.round(os.uptime() / 36) / 100,
    nodeVersion: process.version,
    processes: procs,
    timestamp: new Date().toISOString(),
  };
}

async function diskFree(): Promise<{ freeGb: number | null; totalGb: number | null }> {
  return new Promise((resolve) => {
    exec('df -BG --output=size,avail ' + HOME, { timeout: 5000 }, (err, stdout) => {
      if (err || !stdout) return resolve({ freeGb: null, totalGb: null });
      const line = stdout.trim().split('\n')[1] ?? '';
      const parts = line.trim().split(/\s+/);
      resolve({
        totalGb: Number(parts[0]?.replace(/\D/g, '')) || null,
        freeGb: Number(parts[1]?.replace(/\D/g, '')) || null,
      });
    });
  });
}

export interface ProcessInfo {
  pid: string;
  user: string;
  cpu: string;
  mem: string;
  command: string;
}

/** PROCESS LIST — what is running right now, pattern-filtered. */
export function processList(pattern?: string, limit = 25): Promise<ProcessInfo[]> {
  return new Promise((resolve) => {
    exec('ps aux', { timeout: 8000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) return resolve([]);
      const rows = stdout
        .trim()
        .split('\n')
        .slice(1)
        .map((line) => {
          const m = line.trim().match(/^(\S+)\s+(\d+)\s+(\S+)\s+(\S+)\s+.*?(\S.*)$/);
          if (!m) return null;
          return { user: m[1], pid: m[2], cpu: m[3], mem: m[4], command: m[5].slice(0, 120) };
        })
        .filter((p): p is ProcessInfo => p !== null);
      const filtered = pattern
        ? rows.filter(
            (p) =>
              p.command.toLowerCase().includes(pattern.toLowerCase()) ||
              p.pid === pattern
          )
        : rows;
      resolve(filtered.slice(0, limit));
    });
  });
}

const SIGNAL_BLOCKLIST = [
  /next-server/i,
  /node \/home\/z\/my-project/i,
  /zcode-driver/i,
  /postcss/i,
];

/** PROCESS SIGNAL — terminate or signal a process (self-destruction guarded). */
export async function processSignal(pid: string, signal = 'SIGTERM'): Promise<string> {
  if (!/^\d+$/.test(pid)) throw new Error('A numeric pid is required.');
  const procs = await processList(pid);
  const target = procs.find((p) => p.pid === pid);
  if (target && SIGNAL_BLOCKLIST.some((re) => re.test(target.command))) {
    throw new Error('Blocked: refusing to signal a MAKOS-critical process.');
  }
  return new Promise((resolve) => {
    exec(`kill -s ${signal} ${pid}`, { timeout: 5000 }, (err, _o, stderr) => {
      resolve(
        err || stderr
          ? `Signal failed: ${stderr || err?.message}`
          : `Sent ${signal} to pid ${pid}${target ? ` (${target.command.slice(0, 60)})` : ''}.`
      );
    });
  });
}

/** LAUNCH APP — start a detached application with optional args. */
export async function launchApp(command: string, args: string[] = []): Promise<string> {
  const blocked = [/rm\s+-rf/, /mkfs/, /shutdown|reboot|halt/i, /:\(\)\s*\{\s*:\|:\s*&\s*\};/];
  if (blocked.some((re) => re.test(command))) {
    throw new Error('Blocked by the launch guard.');
  }
  const child = spawn(command, args, {
    cwd: HOME,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return `Launched ${command} ${args.join(' ')} (pid ${child.pid}).`;
}

/** FILE TREE — walk the workspace volume up to a depth. */
export async function fileTree(path = '/', depth = 2): Promise<string[]> {
  const res = await fileOperation('list', path);
  const entries = (res.entries ?? []).map((e) => `${e.type === 'directory' ? '📁' : '📄'} ${e.name}`);
  if (depth > 1) {
    const dirs = (res.entries ?? []).filter((e) => e.type === 'directory').slice(0, 6);
    for (const d of dirs) {
      const sub = await fileOperation('list', path === '/' ? `/${d.name}` : `${path}/${d.name}`);
      for (const e of (sub.entries ?? []).slice(0, 8)) {
        entries.push(`  ${e.type === 'directory' ? '📁' : '📄'} ${d.name}/${e.name}`);
      }
    }
  }
  return entries;
}
