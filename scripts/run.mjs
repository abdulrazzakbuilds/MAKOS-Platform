// Cross-platform launcher for dev, build, and start scripts (Windows, macOS, Linux).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv[2];

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
    shell: process.platform === 'win32',
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if ((result.status ?? 1) !== 0) {
    process.exit(result.status ?? 1);
  }
}

function nextBin() {
  const local = path.join(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'next.cmd' : 'next');
  return fs.existsSync(local) ? local : 'next';
}

if (mode === 'dev') {
  const opts = [process.env.NODE_OPTIONS, '--max-old-space-size=3072'].filter(Boolean).join(' ');
  run(nextBin(), ['dev', '-p', process.env.PORT ?? '3000'], { NODE_OPTIONS: opts });
} else if (mode === 'build') {
  run(nextBin(), ['build']);
  fs.cpSync(path.join('.next', 'static'), path.join('.next', 'standalone', '.next', 'static'), { recursive: true });
  fs.cpSync('public', path.join('.next', 'standalone', 'public'), { recursive: true });
} else if (mode === 'start') {
  const server = path.join('.next', 'standalone', 'server.js');
  if (!fs.existsSync(server)) {
    console.error('Standalone build not found. Run "npm run build" or "bun run build" first.');
    process.exit(1);
  }
  run(process.execPath, [server], { NODE_ENV: 'production' });
} else {
  console.error('Usage: node scripts/run.mjs <dev|build|start>');
  process.exit(2);
}
