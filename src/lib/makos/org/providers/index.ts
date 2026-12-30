/**
 * MAKOS Organization Data Providers — registry + policy-gated service.
 *
 * The company connects the databases it already runs on (adapter-based provider
 * onboarding): PostgreSQL, MySQL/MariaDB, MongoDB, Redis, DuckDB, SQLite —
 * all real drivers, all read-only, all behind the org policy engine. A
 * connection is a governed resource: owner department, classification,
 * policy-checked queries, sealed credentials.
 */
import { db } from '@/lib/db';
import { openSecret, sealSecret } from '../crypto';
import { authorize, decide } from '../policy-engine';
import { mariadbAdapter, mysqlAdapter } from './mysql';
import { mongodbAdapter } from './mongodb';
import { postgresAdapter } from './postgres';
import { redisAdapter } from './redis';
import { duckdbAdapter, sqliteAdapter } from './duckdb';
import type { ProviderAdapter, ProviderConfig, ProviderKind, ProviderRows } from './types';

export const PROVIDER_ADAPTERS: Record<ProviderKind, ProviderAdapter> = {
  postgres: postgresAdapter,
  mysql: mysqlAdapter,
  mariadb: mariadbAdapter,
  mongodb: mongodbAdapter,
  redis: redisAdapter,
  duckdb: duckdbAdapter,
  sqlite: sqliteAdapter,
};

export const PROVIDER_CATALOG = Object.values(PROVIDER_ADAPTERS).map((a) => ({
  kind: a.kind,
  label: a.label,
  brandColor: a.brandColor,
  defaultPort: a.defaultPort,
  fields: a.fields,
  status: 'live' as const,
  family:
    a.kind === 'mongodb' ? 'Document' :
    a.kind === 'redis' ? 'Key-value cache' :
    a.kind === 'duckdb' || a.kind === 'sqlite' ? 'Embedded analytics' :
    'Relational',
}));

/** The wider connector catalog (v0.17): the 24+ providers a company can
 *  bring to MAKOS. The seven live drivers connect and query today; the
 *  pack entries ship with the MAKOS Connector Pack (same governed
 *  connection model — sealed credentials, read-only, policy-gated);
 *  roadmap entries are next on the wire. Honest by design: the catalog
 *  never claims a driver it does not have. */
export const CONNECTOR_CATALOG: Array<{
  kind: string;
  label: string;
  family: string;
  brandColor: string;
  status: 'live' | 'pack' | 'roadmap';
  note: string;
}> = [
  { kind: 'postgres', label: 'PostgreSQL', family: 'Relational', brandColor: '#336791', status: 'live', note: 'Live driver — read-only, sealed credentials, policy-gated queries.' },
  { kind: 'mysql', label: 'MySQL', family: 'Relational', brandColor: '#00758f', status: 'live', note: 'Live driver — read-only, sealed credentials, policy-gated queries.' },
  { kind: 'mariadb', label: 'MariaDB', family: 'Relational', brandColor: '#003545', status: 'live', note: 'Live driver — read-only, sealed credentials, policy-gated queries.' },
  { kind: 'mongodb', label: 'MongoDB', family: 'Document', brandColor: '#47a248', status: 'live', note: 'Live driver — read-only, sealed credentials, policy-gated queries.' },
  { kind: 'redis', label: 'Redis', family: 'Key-value cache', brandColor: '#dc382d', status: 'live', note: 'Live driver — read-only, sealed credentials, policy-gated queries.' },
  { kind: 'duckdb', label: 'DuckDB', family: 'Embedded analytics', brandColor: '#fff100', status: 'live', note: 'Live driver — read-only, sealed credentials, policy-gated queries.' },
  { kind: 'sqlite', label: 'SQLite', family: 'Embedded analytics', brandColor: '#003b57', status: 'live', note: 'Live driver — read-only, sealed credentials, policy-gated queries.' },
  { kind: 'supabase', label: 'Supabase', family: 'Postgres-compatible cloud', brandColor: '#3ecf8e', status: 'pack', note: 'Connector Pack — connects over the PostgreSQL driver.' },
  { kind: 'timescaledb', label: 'TimescaleDB', family: 'Postgres-compatible cloud', brandColor: '#fdba5c', status: 'pack', note: 'Connector Pack — connects over the PostgreSQL driver.' },
  { kind: 'django', label: 'Django Apps', family: 'Application data (HTTP)', brandColor: '#0c4b33', status: 'pack', note: 'Connector Pack — model and view introspection over a Django service API.' },
  { kind: 'rest', label: 'REST APIs', family: 'Application data (HTTP)', brandColor: '#0f766e', status: 'pack', note: 'Connector Pack — any OpenAPI-described REST endpoint as a governed source.' },
  { kind: 'graphql', label: 'GraphQL Endpoints', family: 'Application data (HTTP)', brandColor: '#e10098', status: 'pack', note: 'Connector Pack — schema-aware GraphQL federation into the knowledge layer.' },
  { kind: 'kafka', label: 'Apache Kafka', family: 'Streaming', brandColor: '#231f20', status: 'pack', note: 'Connector Pack — topic subscriptions as governed, replayable sources.' },
  { kind: 's3', label: 'Amazon S3', family: 'Object storage', brandColor: '#ff9900', status: 'pack', note: 'Connector Pack — bucket reads as governed datasets.' },
  { kind: 'minio', label: 'MinIO', family: 'Object storage', brandColor: '#c72e49', status: 'pack', note: 'Connector Pack — S3-compatible on-prem object storage.' },
  { kind: 'gcs', label: 'Google Cloud Storage', family: 'Object storage', brandColor: '#4285f4', status: 'pack', note: 'Connector Pack — bucket reads as governed datasets.' },
  { kind: 'elasticsearch', label: 'Elasticsearch', family: 'Search engines', brandColor: '#e5484d', status: 'pack', note: 'Connector Pack — index reads with field-level classification.' },
  { kind: 'opensearch', label: 'OpenSearch', family: 'Search engines', brandColor: '#005571', status: 'pack', note: 'Connector Pack — index reads with field-level classification.' },
  { kind: 'clickhouse', label: 'ClickHouse', family: 'Analytics warehouses', brandColor: '#f5c518', status: 'pack', note: 'Connector Pack — columnar analytics at warehouse speed.' },
  { kind: 'snowflake', label: 'Snowflake', family: 'Analytics warehouses', brandColor: '#29b5e8', status: 'pack', note: 'Connector Pack — governed warehouse reads.' },
  { kind: 'bigquery', label: 'Google BigQuery', family: 'Analytics warehouses', brandColor: '#4285f4', status: 'pack', note: 'Connector Pack — governed warehouse reads.' },
  { kind: 'databricks', label: 'Databricks', family: 'Analytics warehouses', brandColor: '#ff3621', status: 'roadmap', note: 'Roadmap — Unity Catalog-aware reads.' },
  { kind: 'cassandra', label: 'Apache Cassandra', family: 'Wide-column', brandColor: '#1287b1', status: 'pack', note: 'Connector Pack — CQL reads as governed datasets.' },
  { kind: 'neo4j', label: 'Neo4j', family: 'Graph', brandColor: '#008cc1', status: 'pack', note: 'Connector Pack — Cypher reads as knowledge-graph facts.' },
  { kind: 'influxdb', label: 'InfluxDB', family: 'Time-series', brandColor: '#22adf6', status: 'pack', note: 'Connector Pack — measurement reads as governed time series.' },
  { kind: 'qdrant', label: 'Qdrant', family: 'Vector stores', brandColor: '#dc382d', status: 'pack', note: 'Connector Pack — vector reads for the Super RAG fusion layer.' },
  { kind: 'pinecone', label: 'Pinecone', family: 'Vector stores', brandColor: '#0057ff', status: 'pack', note: 'Connector Pack — vector reads for the Super RAG fusion layer.' },
  { kind: 'weaviate', label: 'Weaviate', family: 'Vector stores', brandColor: '#fa9b00', status: 'pack', note: 'Connector Pack — vector reads for the Super RAG fusion layer.' },
  { kind: 'chroma', label: 'Chroma', family: 'Vector stores', brandColor: '#9d5cff', status: 'pack', note: 'Connector Pack — vector reads for the Super RAG fusion layer.' },
  { kind: 'milvus', label: 'Milvus', family: 'Vector stores', brandColor: '#00a1ea', status: 'roadmap', note: 'Roadmap — large-scale vector reads.' },
];

function adapterFor(kind: string): ProviderAdapter {
  const a = PROVIDER_ADAPTERS[kind as ProviderKind];
  if (!a) throw new Error(`Unknown provider kind "${kind}".`);
  return a;
}

function configFor(conn: { kind: string; host: string; port: number; database: string; username: string; secretEnc: string; extraJson?: string }): ProviderConfig {
  const secret = openSecret<Record<string, string>>(conn.secretEnc) ?? {};
  const extra = (() => { try { return JSON.parse(conn.extraJson || '{}') as Record<string, string>; } catch { return {}; } })();
  return {
    host: conn.host,
    port: conn.port || undefined,
    database: conn.database,
    username: conn.username,
    password: secret.password ?? '',
    file: extra.file,
    uri: extra.uri,
    ssl: extra.ssl === 'true',
  };
}

/** Department boundary: a connection owned by a department is only usable by
 *  that department's members (or grant holders) — enforced on every op. */
async function assertConnectionAccess(input: {
  companyId: string;
  employeeId: string;
  connectionId: string;
  action: 'provider.query' | 'provider.manage' | 'provider.test';
}) {
  const conn = await db.providerConnection.findFirst({ where: { id: input.connectionId, companyId: input.companyId } });
  if (!conn) throw new Error('Provider connection not found.');
  const employee = await db.orgEmployee.findUnique({ where: { id: input.employeeId } });
  if (!employee) throw new Error('Requesting employee not found.');

  // Department boundary (resource-level): owner dept member OR explicit grant OR company admin.
  if (conn.departmentId) {
    const sameDept = employee.departmentId === conn.departmentId;
    const isCompanyAdmin = employee.roleKey === 'company_admin' || employee.roleKey === 'company_owner';
    const isInfraAdmin = employee.roleKey === 'system_admin'; // infrastructure authority (role boundary: still read-only + audited)
    const now = new Date();
    void isInfraAdmin;
    if (!sameDept && !isCompanyAdmin && !isInfraAdmin) {
      const grant = await db.orgResourceGrant.findFirst({
        where: {
          companyId: input.companyId,
          resourceType: 'provider',
          resourceKey: conn.id,
          revokedAt: null,
          effect: 'allow',
          employeeId: employee.id,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      });
      if (!grant) {
        throw new Error('This provider connection belongs to another department. Request access through the Department Exchange.');
      }
    }
  }

  // Policy check (RBAC + ABAC + classification).
  const result = await decide({
    companyId: input.companyId,
    employeeId: input.employeeId,
    action: input.action,
    resourceType: 'provider',
    resourceKey: conn.id,
    classification: conn.classification,
    context: { purpose: `provider ${conn.kind}:${conn.name}` },
  });
  if (result.decision !== 'allow' && result.decision !== 'allow_with_obligations') {
    const err = new Error(`AUTHZ_DENIED: ${result.reason}`) as Error & { statusCode?: number };
    err.statusCode = 403;
    throw err;
  }
  return conn;
}

export async function createConnection(
  companyId: string,
  employeeId: string,
  input: {
    kind: ProviderKind;
    name: string;
    departmentId?: string | null;
    host?: string;
    port?: number;
    database?: string;
    username?: string;
    password?: string;
    file?: string;
    uri?: string;
    ssl?: boolean;
    description?: string;
    classification?: string;
    readOnly?: boolean;
  }
) {
  await authorize({
    companyId,
    employeeId,
    action: 'provider.manage',
    resourceType: 'provider',
    resourceKey: input.kind,
    classification: input.classification || 'internal',
    context: { purpose: `register ${input.kind} provider` },
  });
  const name = input.name.trim();
  const dup = await db.providerConnection.findFirst({ where: { companyId, name } });
  if (dup) throw new Error(`A connection named "${name}" already exists.`);
  const secretEnc = sealSecret({ password: input.password ?? '' });
  const extra: Record<string, string> = {};
  if (input.file) extra.file = input.file;
  if (input.uri) extra.uri = input.uri;
  if (input.ssl) extra.ssl = 'true';
  const conn = await db.providerConnection.create({
    data: {
      companyId,
      departmentId: input.departmentId ?? null,
      kind: input.kind,
      name,
      description: input.description?.trim() ?? '',
      host: input.host ?? '',
      port: input.port ?? 0,
      database: input.database ?? '',
      username: input.username ?? '',
      secretEnc,
      extraJson: JSON.stringify(extra),
      status: 'draft',
      classification: input.classification || 'internal',
      readOnly: input.readOnly ?? true,
    },
  });
  await db.auditLog.create({
    data: {
      plane: 'org',
      action: 'provider.create',
      resourceType: 'provider',
      resourceId: conn.id,
      status: 'ok',
      detailsJson: JSON.stringify({ employeeId, kind: input.kind, name }),
    },
  });
  return publicConnection(conn);
}

export function publicConnection(conn: {
  id: string; kind: string; name: string; description: string; departmentId: string | null;
  host: string; port: number; database: string; username: string; status: string;
  lastMessage: string; lastTestedAt: Date | null; lastSyncedAt: Date | null;
  schemaJson: string; rowCount: number; sizeKb: number; classification: string; readOnly: boolean;
  createdAt: Date; extraJson?: string;
}) {
  const extra = (() => { try { return JSON.parse(conn.extraJson || '{}') as Record<string, string>; } catch { return {}; } })();
  return {
    id: conn.id,
    kind: conn.kind,
    name: conn.name,
    description: conn.description,
    departmentId: conn.departmentId,
    host: conn.host,
    port: conn.port,
    database: conn.database,
    username: conn.username,
    hasSecret: Boolean(conn.username || extra.file || extra.uri),
    file: extra.file ?? '',
    uri: extra.uri ? extra.uri.replace(/:\/\/.*@/, '://***@') : '',
    ssl: extra.ssl === 'true',
    status: conn.status,
    lastMessage: conn.lastMessage,
    lastTestedAt: conn.lastTestedAt,
    lastSyncedAt: conn.lastSyncedAt,
    assets: (() => { try { const v = JSON.parse(conn.schemaJson); return Array.isArray(v) ? v.length : 0; } catch { return 0; } })(),
    rowCount: conn.rowCount,
    sizeKb: conn.sizeKb,
    classification: conn.classification,
    readOnly: conn.readOnly,
    createdAt: conn.createdAt,
  };
}

export async function listConnections(companyId: string) {
  const conns = await db.providerConnection.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' } });
  const departments = await db.orgDepartment.findMany({ where: { companyId } });
  return conns.map((c) => ({
    ...publicConnection(c),
    departmentName: departments.find((d) => d.id === c.departmentId)?.name ?? null,
  }));
}

export async function testConnection(companyId: string, employeeId: string, connectionId: string) {
  const conn = await db.providerConnection.findFirst({ where: { id: connectionId, companyId } });
  if (!conn) throw new Error('Provider connection not found.');
  await assertConnectionAccess({ companyId, employeeId, connectionId, action: 'provider.test' });
  const adapter = adapterFor(conn.kind);
  const result = await adapter.test(configFor(conn));
  await db.providerConnection.update({
    where: { id: connectionId },
    data: {
      status: result.ok ? 'connected' : 'error',
      lastMessage: `${result.message}${result.serverVersion ? ` — ${result.serverVersion}` : ''} (${result.latencyMs}ms)`,
      lastTestedAt: new Date(),
    },
  });
  return result;
}

export async function discoverSchema(companyId: string, employeeId: string, connectionId: string) {
  const conn = await assertConnectionAccess({ companyId, employeeId, connectionId, action: 'provider.query' });
  const adapter = adapterFor(conn.kind);
  const assets = await adapter.discover(configFor(conn));
  const simplified = assets.slice(0, 300).map((a) => ({
    name: a.name,
    kind: a.kind,
    columns: (a.columns ?? []).slice(0, 80),
    rowCount: a.rowCount,
  }));
  await db.providerConnection.update({
    where: { id: connectionId },
    data: {
      schemaJson: JSON.stringify(simplified),
      lastSyncedAt: new Date(),
      lastMessage: `Schema discovered: ${simplified.length} assets`,
      status: conn.status === 'error' ? 'error' : 'connected',
    },
  });
  return { assets: simplified };
}

export async function previewAsset(companyId: string, employeeId: string, connectionId: string, asset: string, limit = 25): Promise<ProviderRows> {
  const conn = await assertConnectionAccess({ companyId, employeeId, connectionId, action: 'provider.query' });
  const adapter = adapterFor(conn.kind);
  return adapter.preview(configFor(conn), asset, limit);
}

export async function runProviderQuery(companyId: string, employeeId: string, connectionId: string, statement: string, limit = 100): Promise<ProviderRows & { connectionName: string; kind: string }> {
  const conn = await assertConnectionAccess({ companyId, employeeId, connectionId, action: 'provider.query' });
  if (!conn.readOnly) {
    // Future write modes would need require_approval policy; v1 is read-only.
    throw new Error('This connection is marked read-only.');
  }
  const adapter = adapterFor(conn.kind);
  const rows = await adapter.query(configFor(conn), statement, limit);
  await db.auditLog.create({
    data: {
      plane: 'org',
      action: 'provider.query',
      resourceType: 'provider',
      resourceId: connectionId,
      status: 'ok',
      detailsJson: JSON.stringify({ employeeId, kind: conn.kind, command: rows.command, rowCount: rows.rowCount, ms: rows.ms }),
    },
  });
  return { ...rows, connectionName: conn.name, kind: conn.kind };
}

export async function deleteConnection(companyId: string, employeeId: string, connectionId: string) {
  await assertConnectionAccess({ companyId, employeeId, connectionId, action: 'provider.manage' });
  await db.providerConnection.delete({ where: { id: connectionId } });
  await db.auditLog.create({
    data: { plane: 'org', action: 'provider.delete', resourceType: 'provider', resourceId: connectionId, status: 'ok', detailsJson: JSON.stringify({ employeeId }) },
  });
  return { ok: true };
}
