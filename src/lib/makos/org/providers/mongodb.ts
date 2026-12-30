/**
 * MongoDB adapter - real live connections via the official `mongodb` driver.
 * Schema discovery lists collections + sampled field shapes; queries accept
 * a JSON filter (find) or an aggregation pipeline (read stages only).
 */
import type { ProviderAdapter, ProviderAsset, ProviderConfig, ProviderRows, ProviderTestResult } from './types';
import { assertReadOnlyMongo, cell, clampLimit, withTimeout } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

async function clientFor(config: ProviderConfig): Promise<{ client: any; db: any }> {
  const { MongoClient } = await import('mongodb');
  const uri =
    config.uri ||
    `mongodb://${encodeURIComponent(config.username || '')}:${encodeURIComponent(config.password || '')}@${config.host || '127.0.0.1'}:${config.port || 27017}/${config.database || 'admin'}`;
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8_000, connectTimeoutMS: 8_000 });
  await withTimeout(client.connect(), 10_000, 'connect');
  return { client, db: client.db(config.database || 'admin') };
}

function inferColumns(docs: any[]): string[] {
  const keys = new Set<string>();
  for (const d of docs.slice(0, 25)) {
    if (d && typeof d === 'object') for (const k of Object.keys(d)) keys.add(k);
  }
  return [...keys];
}

export const mongodbAdapter: ProviderAdapter = {
  kind: 'mongodb',
  label: 'MongoDB',
  brandColor: '#47A248',
  defaultPort: 27017,
  fields: [
    { key: 'uri', label: 'Connection URI', placeholder: 'mongodb://host:27017 (optional)', optional: true },
    { key: 'host', label: 'Host', placeholder: 'mongo.company.internal' },
    { key: 'port', label: 'Port', placeholder: '27017' },
    { key: 'database', label: 'Database', placeholder: 'business' },
    { key: 'username', label: 'User', placeholder: 'makos_reader', optional: true },
    { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
  ],
  async test(config): Promise<ProviderTestResult> {
    const t0 = Date.now();
    let client: any;
    try {
      ({ client } = await clientFor(config));
      const info = await client.db('admin').command({ buildInfo: 1 });
      return { ok: true, message: 'Connected', serverVersion: String(info.version ?? ''), latencyMs: Date.now() - t0 };
    } catch (e: any) {
      return { ok: false, message: e.message ?? 'Connection failed', latencyMs: Date.now() - t0 };
    } finally {
      try { await client?.close(); } catch { /* noop */ }
    }
  },
  async discover(config): Promise<ProviderAsset[]> {
    let client: any;
    try {
      const mongoCtx = await clientFor(config);
      client = mongoCtx.client;
      const db = mongoCtx.db;
      const collections = await db.listCollections().toArray();
      const assets: ProviderAsset[] = [];
      for (const c of collections.slice(0, 200)) {
        const sample = await db.collection(c.name).find({}).limit(10).toArray();
        const columns = inferColumns(sample).map((k) => ({
          name: k,
          type: k === '_id' ? 'ObjectId' : (typeof (sample[0] as any)?.[k]) || 'unknown',
        }));
        assets.push({ name: c.name, kind: 'collection', columns, engine: 'mongodb' });
      }
      return assets;
    } finally {
      try { await client?.close(); } catch { /* noop */ }
    }
  },
  async preview(config, asset, limit): Promise<ProviderRows> {
    let client: any;
    try {
      const mongoCtx = await clientFor(config);
      client = mongoCtx.client;
      const db = mongoCtx.db;
      const lim = clampLimit(limit);
      const t0 = Date.now();
      const docs: any[] = await withTimeout(db.collection(asset).find({}).limit(lim).toArray(), 15_000, 'find');
      const columns = inferColumns(docs);
      return {
        columns,
        rows: docs.map((d: any) => columns.map((c) => cell(d[c]))),
        rowCount: docs.length,
        truncated: false,
        command: `db.${asset}.find({})`,
        ms: Date.now() - t0,
      };
    } finally {
      try { await client?.close(); } catch { /* noop */ }
    }
  },
  async query(config, statement, limit): Promise<ProviderRows> {
    // statement forms:
    //   {"collection":"orders","filter":{"status":"paid"}}
    //   {"collection":"orders","pipeline":[{"$match":...},{"$group":...}]}
    let parsed: { collection?: string; filter?: any; pipeline?: any[] };
    try {
      parsed = JSON.parse(statement);
    } catch {
      throw new Error('MongoDB queries must be a JSON object: {"collection":"name","filter":{...}} or {"collection":"name","pipeline":[...]}');
    }
    if (!parsed.collection) throw new Error('Missing "collection" in query.');
    if (parsed.pipeline) {
      const gate = assertReadOnlyMongo(parsed.pipeline);
      if (!gate.ok) throw new Error(gate.reason);
    }
    let client: any;
    try {
      const mongoCtx = await clientFor(config);
      client = mongoCtx.client;
      const db = mongoCtx.db;
      const lim = clampLimit(limit);
      const t0 = Date.now();
      let docs: any[] = [];
      let command = '';
      if (parsed.pipeline) {
        docs = await withTimeout<any>(db.collection(parsed.collection).aggregate(parsed.pipeline).limit(lim).toArray(), 15_000, 'aggregate');
        command = `db.${parsed.collection}.aggregate(pipeline)`;
      } else {
        docs = await withTimeout<any>(db.collection(parsed.collection).find(parsed.filter ?? {}).limit(lim).toArray(), 15_000, 'find');
        command = `db.${parsed.collection}.find(${JSON.stringify(parsed.filter ?? {})})`;
      }
      const columns = inferColumns(docs);
      return {
        columns,
        rows: docs.map((d) => columns.map((c) => cell(d[c]))),
        rowCount: docs.length,
        truncated: false,
        command,
        ms: Date.now() - t0,
      };
    } finally {
      try { await client?.close(); } catch { /* noop */ }
    }
  },
};
