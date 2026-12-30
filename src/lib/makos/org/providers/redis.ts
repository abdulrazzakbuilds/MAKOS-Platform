/**
 * Redis adapter — real live connections via `ioredis`. Read-only command
 * allowlist; results render as key/value rows.
 */
import type { ProviderAdapter, ProviderAsset, ProviderConfig, ProviderRows, ProviderTestResult } from './types';
import { assertReadOnlyRedis, cell, clampLimit, withTimeout } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

async function redisFor(config: ProviderConfig): Promise<any> {
  const Redis = (await import('ioredis')).default;
  return new Redis({
    host: config.host || '127.0.0.1',
    port: config.port || 6379,
    username: config.username || undefined,
    password: config.password || undefined,
    db: config.database ? Number(config.database) || 0 : 0,
    maxRetriesPerRequest: 1,
    connectTimeout: 8_000,
    commandTimeout: 12_000,
  });
}

async function scanKeys(redis: any, limit: number): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [next, batch] = await redis.scan(cursor, 'MATCH', '*', 'COUNT', 100);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== '0' && keys.length < limit);
  return keys;
}

export const redisAdapter: ProviderAdapter = {
  kind: 'redis',
  label: 'Redis',
  brandColor: '#DC382D',
  defaultPort: 6379,
  fields: [
    { key: 'host', label: 'Host', placeholder: 'cache.company.internal' },
    { key: 'port', label: 'Port', placeholder: '6379' },
    { key: 'database', label: 'DB index', placeholder: '0', optional: true },
    { key: 'username', label: 'ACL user', placeholder: 'default', optional: true },
    { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
  ],
  async test(config): Promise<ProviderTestResult> {
    const t0 = Date.now();
    let redis: any;
    try {
      redis = await withTimeout(redisFor(config), 10_000, 'connect');
      const pong = await redis.ping();
      const info = await redis.info('server');
      const ver = /redis_version:([^\r\n]+)/.exec(String(info))?.[1];
      return {
        ok: pong === 'PONG',
        message: pong === 'PONG' ? 'Connected' : `Unexpected PING reply: ${pong}`,
        serverVersion: ver,
        latencyMs: Date.now() - t0,
      };
    } catch (e: any) {
      return { ok: false, message: e.message ?? 'Connection failed', latencyMs: Date.now() - t0 };
    } finally {
      try { await redis?.quit(); } catch { /* noop */ }
    }
  },
  async discover(config): Promise<ProviderAsset[]> {
    let redis: any;
    try {
      redis = await redisFor(config);
      const info = await redis.info('keyspace');
      const assets: ProviderAsset[] = [];
      for (const line of String(info).split('\n')) {
        const m = /^db(\d+):keys=(\d+)/.exec(line.trim());
        if (m) {
          assets.push({
            name: `db${m[1]}`,
            kind: 'keyspace',
            rowCount: Number(m[2]),
            columns: [
              { name: 'key', type: 'string' },
              { name: 'type', type: 'string' },
              { name: 'ttl', type: 'number' },
            ],
            engine: 'redis',
          });
        }
      }
      return assets;
    } finally {
      try { await redis?.quit(); } catch { /* noop */ }
    }
  },
  async preview(config, asset, limit): Promise<ProviderRows> {
    let redis: any;
    try {
      redis = await redisFor(config);
      const lim = clampLimit(limit);
      const t0 = Date.now();
      const keys = await scanKeys(redis, lim);
      const rows: any[][] = [];
      for (const k of keys.slice(0, lim)) {
        const type = await redis.type(k);
        const ttl = await redis.ttl(k);
        rows.push([k, type, ttl]);
      }
      return {
        columns: ['key', 'type', 'ttl'],
        rows,
        rowCount: rows.length,
        truncated: keys.length > lim,
        command: `SCAN 0 MATCH * (key · type · ttl, limit ${lim})`,
        ms: Date.now() - t0,
      };
    } finally {
      try { await redis?.quit(); } catch { /* noop */ }
    }
  },
  async query(config, statement, limit): Promise<ProviderRows> {
    const gate = assertReadOnlyRedis(statement);
    if (!gate.ok) throw new Error(gate.reason);
    let redis: any;
    try {
      redis = await redisFor(config);
      const lim = clampLimit(limit);
      const t0 = Date.now();
      const parts = gate.normalized.split(/\s+/);
      const cmd = parts[0].toUpperCase();
      const args = parts.slice(1);
      let result = await withTimeout(redis.call(cmd, ...args), 15_000, cmd);
      // redis.call returns raw replies: HGETALL arrives as a flat [k,v,k,v]
      // array — normalize to row pairs before rendering.
      if (cmd === 'HGETALL' && Array.isArray(result)) {
        const pairs: any[][] = [];
        for (let i = 0; i + 1 < result.length; i += 2) pairs.push([result[i], result[i + 1]]);
        result = pairs;
      }
      let rows: any[][] = [];
      if (Array.isArray(result)) {
        if (result.length > 0 && Array.isArray(result[0])) rows = result.map((r: any) => r.map(cell));
        else rows = [result.map(cell)];
      } else if (result && typeof result === 'object') {
        rows = Object.entries(result).map(([k, v]) => [cell(k), cell(v)]);
      } else {
        rows = [[cell(result)]];
      }
      const cols =
        rows.length === 0 ? ['result'] :
        rows[0].length === 1 ? ['result'] :
        rows[0].length === 2 ? ['field', 'value'] :
        Array.from({ length: rows[0].length }, (_, i) => `v${i + 1}`);
      return {
        columns: cols,
        rows: rows.slice(0, lim),
        rowCount: Math.min(rows.length, lim),
        truncated: rows.length > lim,
        command: gate.normalized,
        ms: Date.now() - t0,
      };
    } finally {
      try { await redis?.quit(); } catch { /* noop */ }
    }
  },
};
