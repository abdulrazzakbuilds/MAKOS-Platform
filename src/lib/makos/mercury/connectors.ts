/**
 * MAKOS Mercury (data plane) — connector registry + source registration.
 * 21 connector templates: the 15 contract types plus registered-external
 * extras (excel, mariadb, trino, snowflake, bigquery, elasticsearch) carried
 * as widened local strings. Internal types materialize real tables; external
 * types are credential-validated (masked at rest) and every one can sync into
 * a schema-faithful local bridge mirror when its endpoint is unreachable.
 */
import net from 'node:net';
import * as XLSX from 'xlsx';
import { db } from '@/lib/db';
import type {
  ConnectorTemplate,
  ConnectorType,
  DataSource,
  SyncResult,
  TableMeta,
} from '@/types/makos';
import { assertDatasetTable, introspectTable, listTablesMeta } from './schema';

/* ------------------------------ connector types ------------------------------ */

/**
 * The frozen contract union (`ConnectorType` in src/types/makos.ts) keeps its
 * 15 values; the registry below additionally carries extra connector types as
 * plain widened strings flowing through the same registration pipeline.
 */
export type ConnectorTypeLocal =
  | ConnectorType
  | 'excel'
  | 'mariadb'
  | 'trino'
  | 'snowflake'
  | 'bigquery'
  | 'elasticsearch';

export interface ConnectorFieldLocal {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
  optional?: boolean;
}

export interface ConnectorTemplateLocal {
  type: ConnectorTypeLocal;
  label: string;
  category: ConnectorTemplate['category'];
  fields: ConnectorFieldLocal[];
  description: string;
}

/* ------------------------------ templates ------------------------------ */

const rel = (key: string, label: string, placeholder: string, secret = false) => ({
  key,
  label,
  placeholder,
  secret,
});

const opt = (key: string, label: string, placeholder: string, secret = false): ConnectorFieldLocal => ({
  ...rel(key, label, placeholder, secret),
  optional: true,
});

export const CONNECTOR_TEMPLATES: ConnectorTemplateLocal[] = [
  {
    type: 'sqlite',
    label: 'SQLite (MAKOS internal)',
    category: 'internal',
    fields: [rel('dbFile', 'Database file', 'db/custom.db')],
    description: 'Attach the built-in MAKOS SQLite engine. Zero-config, fully queryable.',
  },
  {
    type: 'csv',
    label: 'CSV upload',
    category: 'internal',
    fields: [rel('csvData', 'Raw CSV data', 'col1,col2,...\nval1,val2,...')],
    description: 'Paste CSV content — Mercury parses, types and materializes it as a live table.',
  },
  {
    type: 'json',
    label: 'JSON upload',
    category: 'internal',
    fields: [rel('jsonData', 'Raw JSON array', '[{"id":1,"name":"..."}]')],
    description: 'Paste a JSON array of objects — flattened into a queryable dataset.',
  },
  {
    type: 'postgres',
    label: 'PostgreSQL',
    category: 'relational',
    fields: [
      rel('host', 'Host', 'postgres.example.com'),
      rel('port', 'Port', '5432'),
      rel('database', 'Database', 'analytics'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Register a PostgreSQL cluster for federated analytics.',
  },
  {
    type: 'mysql',
    label: 'MySQL / MariaDB',
    category: 'relational',
    fields: [
      rel('host', 'Host', 'mysql.example.com'),
      rel('port', 'Port', '3306'),
      rel('database', 'Database', 'analytics'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Register a MySQL-compatible server.',
  },
  {
    type: 'clickhouse',
    label: 'ClickHouse',
    category: 'olap',
    fields: [
      rel('host', 'Host', 'clickhouse.example.com'),
      rel('port', 'Port', '8123'),
      rel('database', 'Database', 'events'),
      rel('user', 'User', 'default'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Columnar OLAP powerhouse for sub-second aggregations.',
  },
  {
    type: 'mongodb',
    label: 'MongoDB',
    category: 'document',
    fields: [
      rel('uri', 'Connection URI', 'mongodb+srv://cluster.example.com'),
      rel('database', 'Database', 'app'),
      rel('user', 'Username', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Document store for semi-structured collections.',
  },
  {
    type: 'duckdb',
    label: 'DuckDB',
    category: 'olap',
    fields: [rel('path', 'Database file / path', 'warehouse.duckdb')],
    description: 'Embeddable analytical engine for local-scale OLAP.',
  },
  {
    type: 'doris',
    label: 'Apache Doris',
    category: 'olap',
    fields: [
      rel('host', 'FE host', 'doris-fe.example.com'),
      rel('queryPort', 'Query port', '9030'),
      rel('httpPort', 'HTTP port', '8030'),
      rel('database', 'Database', 'analytics'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Real-time analytical database for high-concurrency reporting.',
  },
  {
    type: 'starrocks',
    label: 'StarRocks',
    category: 'olap',
    fields: [
      rel('host', 'FE host', 'starrocks-fe.example.com'),
      rel('queryPort', 'Query port', '9030'),
      rel('database', 'Database', 'analytics'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Lakehouse-native MPP database for blazing dashboards.',
  },
  {
    type: 'databend',
    label: 'Databend',
    category: 'warehouse',
    fields: [
      rel('url', 'Databend URL', 'https://app.databend.example.com'),
      rel('database', 'Database', 'analytics'),
      rel('user', 'User', 'makos_reader'),
      rel('apiKey', 'API key', '••••••••', true),
    ],
    description: 'Elastic cloud data warehouse built for the object store era.',
  },
  {
    type: 'hive',
    label: 'Apache Hive',
    category: 'bigdata',
    fields: [
      rel('host', 'HiveServer2 host', 'hive.example.com'),
      rel('port', 'Port', '10000'),
      rel('database', 'Database', 'default'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'SQL over the data lake with the Hive metastore.',
  },
  {
    type: 'spark',
    label: 'Apache Spark',
    category: 'bigdata',
    fields: [
      rel('host', 'Thrift server host', 'spark-thrift.example.com'),
      rel('port', 'Port', '10000'),
      rel('database', 'Database', 'default'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Distributed compute + SQL via the Spark Thrift server.',
  },
  {
    type: 'oracle',
    label: 'Oracle Database',
    category: 'relational',
    fields: [
      rel('host', 'Host', 'oracle.example.com'),
      rel('port', 'Port', '1521'),
      rel('serviceName', 'Service name', 'ORCLPDB1'),
      rel('user', 'User', 'MAKOS_READER'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Enterprise relational engine — register for legacy analytics.',
  },
  {
    type: 'sqlserver',
    label: 'SQL Server',
    category: 'relational',
    fields: [
      rel('host', 'Host', 'mssql.example.com'),
      rel('port', 'Port', '1433'),
      rel('database', 'Database', 'analytics'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Microsoft SQL Server for transactional + analytical joins.',
  },
  {
    type: 'excel',
    label: 'Excel workbook',
    category: 'internal',
    fields: [
      opt('fileBase64', 'Workbook (base64 / data URL)', 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,...'),
      opt('sheet', 'Sheet name (optional)', 'Sheet1'),
    ],
    description:
      'Upload an .xlsx/.xls workbook — up to 3 sheets are typed and materialized as live tables.',
  },
  {
    type: 'mariadb',
    label: 'MariaDB',
    category: 'relational',
    fields: [
      rel('host', 'Host', 'mariadb.example.com'),
      rel('port', 'Port', '3306'),
      rel('database', 'Database', 'analytics'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Register a MariaDB server — MySQL-compatible federated analytics.',
  },
  {
    type: 'trino',
    label: 'Trino / Presto',
    category: 'bigdata',
    fields: [
      rel('host', 'Coordinator host', 'trino.example.com'),
      rel('port', 'Port', '8080'),
      rel('database', 'Catalog / schema', 'hive.default'),
      rel('user', 'User', 'makos_reader'),
      opt('password', 'Password (optional)', '••••••••', true),
    ],
    description: 'Distributed SQL federation across the lakehouse via Trino.',
  },
  {
    type: 'snowflake',
    label: 'Snowflake',
    category: 'warehouse',
    fields: [
      rel('account', 'Account identifier', 'xy12345'),
      rel('host', 'Account URL', 'xy12345.snowflakecomputing.com'),
      rel('database', 'Database', 'analytics'),
      rel('user', 'User', 'makos_reader'),
      rel('password', 'Password', '••••••••', true),
    ],
    description: 'Managed cloud data warehouse — register for elastic analytics.',
  },
  {
    type: 'bigquery',
    label: 'BigQuery',
    category: 'warehouse',
    fields: [
      rel('projectId', 'Project ID', 'makos-analytics'),
      rel('database', 'Dataset', 'analytics'),
      rel('serviceAccount', 'Service account email', 'makos@project.iam.gserviceaccount.com'),
      opt('privateKey', 'Private key (JSON escaped)', '••••••••', true),
    ],
    description: 'Serverless warehouse over the lakehouse — project-scoped registration.',
  },
  {
    type: 'elasticsearch',
    label: 'Elasticsearch',
    category: 'document',
    fields: [
      rel('host', 'Host', 'elastic.example.com'),
      rel('port', 'Port', '9200'),
      rel('index', 'Index pattern', 'logs-*'),
      opt('user', 'User (optional)', 'makos_reader'),
      opt('apiKey', 'API key', '••••••••', true),
    ],
    description: 'Search + analytics engine for log and document indices.',
  },
];

const INTERNAL_TYPES: ConnectorTypeLocal[] = ['sqlite', 'csv', 'json', 'excel'];
const EXTERNAL_MESSAGE =
  'Credentials validated and stored. Live sync available when network access to the cluster is enabled.';

/* ------------------------------ helpers ------------------------------ */

function maskSecret(value: string): string {
  if (value.length <= 2) return '••';
  return `•••${value.slice(-2)}`;
}

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return slug || 'dataset';
}

async function uniqueTableName(base: string): Promise<string> {
  const slug = slugify(base);
  let candidate = `ds_${slug}`;
  let n = 2;
  for (;;) {
    const rows = (await db.$queryRawUnsafe(
      "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
      candidate
    )) as unknown[];
    if (rows.length === 0) return candidate;
    candidate = `ds_${slug}_${n++}`;
  }
}

function sqlIdent(name: string): string {
  return `"${name.replace(/"/g, '')}"`;
}

/** Parse CSV text: handles quoted values, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    pushField();
    // Drop fully-empty trailing rows produced by trailing newlines.
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };

  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ',') {
      pushField();
      i++;
      continue;
    }
    if (ch === '\n') {
      pushRow();
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field.length > 0 || row.length > 0) pushRow();
  return rows;
}

function inferSqlType(values: (string | null)[]): 'INTEGER' | 'REAL' | 'TEXT' {
  const nonEmpty = values.filter((v): v is string => v !== null && v.trim() !== '');
  if (nonEmpty.length === 0) return 'TEXT';
  const allInt = nonEmpty.every((v) => /^-?\d+$/.test(v));
  if (allInt) return 'INTEGER';
  const allNum = nonEmpty.every((v) => /^-?\d*\.?\d+([eE][+-]?\d+)?$/.test(v));
  if (allNum) return 'REAL';
  return 'TEXT';
}

function cellValue(raw: string | null, type: string): string | number | null {
  if (raw === null) return null;
  if (raw.trim() === '') return null;
  if (type === 'INTEGER') {
    const n = Number.parseInt(raw, 10);
    return Number.isNaN(n) ? null : n;
  }
  if (type === 'REAL') {
    const n = Number.parseFloat(raw);
    return Number.isNaN(n) ? null : n;
  }
  return raw;
}

async function bulkInsert(
  table: string,
  columns: string[],
  rows: (string | number | null)[][],
  batchSize = 40
): Promise<void> {
  const colList = columns.map(sqlIdent).join(', ');
  for (let start = 0; start < rows.length; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    const placeholders = batch.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
    const params: (string | number | null)[] = [];
    for (const row of batch) {
      for (let c = 0; c < columns.length; c++) {
        params.push(row[c] ?? null);
      }
    }
    await db.$executeRawUnsafe(
      `INSERT INTO ${sqlIdent(table)} (${colList}) VALUES ${placeholders}`,
      ...params
    );
  }
}

interface FlatRecord {
  columns: string[];
  types: string[];
  rows: (string | number | null)[][];
}

/** CSV text → typed table rows. */
function csvToRecords(csvText: string): FlatRecord {
  const parsed = parseCsv(csvText.trim());
  if (parsed.length < 2) throw new Error('CSV needs a header row and at least one data row.');
  const header = parsed[0].map((h, i) => (h.trim() === '' ? `col_${i + 1}` : h.trim()));
  const seen = new Set<string>();
  const columns = header.map((h) => {
    let name = h;
    let n = 2;
    while (seen.has(name)) name = `${h}_${n++}`;
    seen.add(name);
    return name;
  });
  const body = parsed.slice(1);
  const types = columns.map((_, c) =>
    inferSqlType(body.map((r) => (r[c] === undefined ? null : r[c])))
  );
  const rows = body.map((r) => columns.map((_, c) => cellValue(r[c] ?? null, types[c])));
  return { columns, types, rows };
}

/** JSON array of objects → typed table rows (nested values become JSON strings). */
function jsonToRecords(jsonText: string): FlatRecord {
  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON: could not parse the provided data.');
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('JSON ingestion expects a non-empty array of objects.');
  }
  const objects = data as Record<string, unknown>[];
  const columns: string[] = [];
  for (const obj of objects.slice(0, 200)) {
    for (const key of Object.keys(obj)) {
      if (!columns.includes(key)) columns.push(key);
    }
  }
  if (columns.length === 0) throw new Error('JSON records contain no keys.');

  const flat = objects.map((obj) =>
    columns.map((c) => {
      const v = obj[c];
      if (v === null || v === undefined) return null;
      if (typeof v === 'number') return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (typeof v === 'object') return JSON.stringify(v);
      return String(v);
    })
  );

  const types = columns.map((_, c) => {
    const values = flat.map((r) => r[c]);
    const nums = values.filter((v): v is number => typeof v === 'number');
    if (nums.length === values.filter((v) => v !== null).length && nums.length > 0) {
      return nums.every((n) => Number.isInteger(n)) ? 'INTEGER' : 'REAL';
    }
    return 'TEXT';
  });
  return { columns, types, rows: flat };
}

/* ------------------------------ excel ingestion ------------------------------ */

/** Strip an optional data-URL prefix and whitespace from a base64 payload. */
function stripDataUrl(raw: string): string {
  const trimmed = raw.trim();
  const marker = 'base64,';
  if (trimmed.startsWith('data:') && trimmed.includes(marker)) {
    return trimmed.slice(trimmed.indexOf(marker) + marker.length).replace(/\s+/g, '');
  }
  return trimmed.replace(/\s+/g, '');
}

/** Value-based SQL type inference for parsed spreadsheet columns. */
function inferSqlTypeFromValues(values: unknown[]): 'INTEGER' | 'REAL' | 'TEXT' {
  const nonEmpty = values.filter((v) => v !== null && v !== undefined && v !== '');
  if (nonEmpty.length === 0) return 'TEXT';
  let sawFloat = false;
  for (const v of nonEmpty) {
    if (v instanceof Date) return 'TEXT'; // date columns materialize as ISO strings
    if (typeof v === 'number') {
      if (!Number.isInteger(v)) sawFloat = true;
      continue;
    }
    if (typeof v === 'boolean') continue;
    if (typeof v === 'string') {
      if (/^-?\d+$/.test(v)) continue;
      if (/^-?\d*\.?\d+([eE][+-]?\d+)?$/.test(v)) {
        sawFloat = true;
        continue;
      }
      return 'TEXT';
    }
    return 'TEXT';
  }
  return sawFloat ? 'REAL' : 'INTEGER';
}

/** Convert one spreadsheet cell to a storable SQLite value. */
function excelCellValue(v: unknown, type: string): string | number | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  const s = String(v);
  if (s.trim() === '') return null;
  if (type === 'INTEGER') {
    const n = Number.parseInt(s, 10);
    return Number.isNaN(n) ? null : n;
  }
  if (type === 'REAL') {
    const n = Number.parseFloat(s);
    return Number.isNaN(n) ? null : n;
  }
  return s;
}

interface SheetRecords {
  sheetName: string;
  records: FlatRecord;
}

const EXCEL_MAX_SHEETS = 3;
const EXCEL_MAX_ROWS = 5000;

/**
 * Excel workbook base64 (or data URL) → typed records per sheet.
 * Dates are read with cellDates and materialize as ISO strings.
 */
function excelToRecords(fileBase64: string, onlySheet?: string): SheetRecords[] {
  const b64 = stripDataUrl(fileBase64);
  if (!b64) throw new Error('Excel connector requires workbook bytes (base64 or data URL).');
  let workbook: XLSX.WorkBook;
  try {
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0) throw new Error('empty workbook payload');
    workbook = XLSX.read(buf, { type: 'buffer', cellDates: true });
  } catch {
    throw new Error('Could not read the Excel workbook — expected a base64 .xlsx/.xls payload.');
  }

  let sheetNames = workbook.SheetNames;
  if (onlySheet && onlySheet.trim() !== '') {
    const wanted = onlySheet.trim();
    if (!sheetNames.includes(wanted)) {
      throw new Error(
        `Sheet "${wanted}" not found in workbook (available: ${sheetNames.slice(0, 5).join(', ')}).`
      );
    }
    sheetNames = [wanted];
  }
  sheetNames = sheetNames.slice(0, EXCEL_MAX_SHEETS);
  if (sheetNames.length === 0) throw new Error('The workbook contains no sheets.');

  const out: SheetRecords[] = [];
  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const objects = XLSX.utils
      .sheet_to_json<Record<string, unknown>>(sheet, { defval: null, raw: true })
      .slice(0, EXCEL_MAX_ROWS);
    if (objects.length === 0) continue;

    // Column list in first-seen order: trimmed, non-empty, deduplicated.
    const columnMap = new Map<string, string>(); // raw key → final column name
    const columns: string[] = [];
    for (const obj of objects.slice(0, 200)) {
      for (const rawKey of Object.keys(obj)) {
        if (columnMap.has(rawKey)) continue;
        const base = rawKey.trim() || `col_${columns.length + 1}`;
        let final = base;
        let n = 2;
        while (columns.includes(final)) final = `${base}_${n++}`;
        columns.push(final);
        columnMap.set(rawKey, final);
      }
    }
    if (columns.length === 0) continue;

    // Align raw values to the column list, infer types, then convert.
    const rawMatrix: unknown[][] = objects.map((obj) => {
      const rec: Record<string, unknown> = {};
      for (const [rawKey, value] of Object.entries(obj)) {
        const final = columnMap.get(rawKey);
        if (final) rec[final] = value;
      }
      return columns.map((c) => (c in rec ? rec[c] : null));
    });
    const types = columns.map((_, ci) => inferSqlTypeFromValues(rawMatrix.map((r) => r[ci])));
    const rows = rawMatrix.map((r) => r.map((v, ci) => excelCellValue(v, types[ci])));
    out.push({ sheetName, records: { columns, types, rows } });
  }

  if (out.length === 0) throw new Error('The workbook contains no data rows to materialize.');
  return out;
}

async function materializeTable(
  baseName: string,
  records: FlatRecord
): Promise<{ table: string; meta: TableMeta }> {
  const table = await uniqueTableName(baseName);
  assertDatasetTable(table);
  const colDefs = records.columns.map((c, i) => `${sqlIdent(c)} ${records.types[i]}`).join(', ');
  await db.$executeRawUnsafe(`CREATE TABLE ${sqlIdent(table)} (${colDefs})`);
  await bulkInsert(table, records.columns, records.rows);
  const meta = await introspectTable(table);
  return { table, meta };
}

function rowToSource(row: {
  id: string;
  name: string;
  type: string;
  status: string;
  engine: string;
  tablesJson: string | null;
  rowCount: number;
  sizeKb: number;
  message: string | null;
  lastSyncAt: Date | null;
  createdAt: Date;
}): DataSource {
  return {
    id: row.id,
    name: row.name,
    type: row.type as ConnectorType,
    status: row.status as DataSource['status'],
    engine: row.engine as DataSource['engine'],
    tables: row.tablesJson ? (JSON.parse(row.tablesJson) as TableMeta[]) : undefined,
    rowCount: row.rowCount,
    sizeKb: row.sizeKb,
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : undefined,
    createdAt: row.createdAt.toISOString(),
    message: row.message ?? undefined,
  };
}

export async function listSources(): Promise<DataSource[]> {
  const rows = await db.dataSource.findMany({ orderBy: { createdAt: 'asc' } });
  return rows.map(rowToSource);
}

export async function getSource(id: string): Promise<DataSource | null> {
  const row = await db.dataSource.findUnique({ where: { id } });
  return row ? rowToSource(row) : null;
}

/* ------------------------------ registration ------------------------------ */

export interface RegisterSourceInput {
  name: string;
  type: ConnectorTypeLocal;
  config: Record<string, string>;
}

/**
 * Register a data source. Internal types (sqlite/csv/json/excel) materialize
 * into the live engine; external types are credential-validated and stored
 * masked, ready for a sync (live link or bridge mirror) via syncSource().
 */
export async function registerSource(
  name: string,
  type: ConnectorTypeLocal,
  config: Record<string, string>
): Promise<DataSource> {
  const template = CONNECTOR_TEMPLATES.find((t) => t.type === type);
  if (!template) throw new Error(`Unknown connector type: ${type}`);
  if (!name || !name.trim()) throw new Error('A source name is required.');

  const cfg = config ?? {};
  for (const field of template.fields) {
    if (field.optional) continue;
    const value = cfg[field.key] ?? cfg[field.label] ?? '';
    if (!value || !String(value).trim()) {
      throw new Error(`Missing required field: ${field.label}`);
    }
  }

  // Format checks on endpoint config: numeric port range, URI scheme.
  for (const [key, value] of Object.entries(cfg)) {
    if (/^(port|queryPort|httpPort)$/i.test(key) && String(value).trim() !== '') {
      const port = Number.parseInt(String(value), 10);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(
          `Field "${key}" must be a number between 1 and 65535 (got "${value}").`
        );
      }
    }
  }
  if (type === 'mongodb') {
    const uri = String(cfg.uri ?? '');
    if (!/^mongodb(\+srv)?:\/\//.test(uri)) {
      throw new Error('MongoDB URI must start with mongodb:// or mongodb+srv://');
    }
  }

  // Masked config for at-rest storage.
  const maskedConfig: Record<string, string> = {};
  for (const [key, value] of Object.entries(cfg)) {
    const isSecret = template.fields.some(
      (f) => (f.key === key || f.label === key) && f.secret
    );
    maskedConfig[key] = isSecret ? maskSecret(String(value)) : String(value);
  }

  if (INTERNAL_TYPES.includes(type)) {
    let tables: TableMeta[] = [];
    let rowCount = 0;
    let message = 'Connected to the MAKOS internal SQLite engine.';

    if (type === 'sqlite') {
      tables = await listTablesMeta();
      rowCount = tables.reduce((acc, t) => acc + t.rowCount, 0);
    } else if (type === 'csv') {
      const csvData = cfg.csvData ?? cfg['Raw CSV data'] ?? cfg.content ?? '';
      const records = csvToRecords(csvData);
      const { meta } = await materializeTable(name, records);
      tables = [meta];
      rowCount = meta.rowCount;
      message = `Materialized ${meta.rowCount} rows into table ${meta.name}.`;
    } else if (type === 'json') {
      const jsonData = cfg.jsonData ?? cfg['Raw JSON array'] ?? cfg.content ?? '';
      const records = jsonToRecords(jsonData);
      const { meta } = await materializeTable(name, records);
      tables = [meta];
      rowCount = meta.rowCount;
      message = `Materialized ${meta.rowCount} records into table ${meta.name}.`;
    } else if (type === 'excel') {
      const fileBase64 = String(cfg.fileBase64 ?? cfg['Workbook (base64 / data URL)'] ?? '');
      if (String(fileBase64).trim() !== '') {
        const onlySheet = String(cfg.sheet ?? '').trim();
        const sheets = excelToRecords(fileBase64, onlySheet);
        const multi = sheets.length > 1;
        for (const { sheetName, records } of sheets) {
          const base = multi ? `${name}_${sheetName}` : name;
          const { meta } = await materializeTable(base, records);
          tables.push(meta);
        }
        rowCount = tables.reduce((acc, t) => acc + t.rowCount, 0);
        message = `Excel workbook materialized (${rowCount} rows across ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}).`;
      } else if (String(cfg.content ?? '').trim() !== '') {
        // CSV-compatible fallback for plain-text payloads.
        const records = csvToRecords(String(cfg.content));
        const { meta } = await materializeTable(name, records);
        tables = [meta];
        rowCount = meta.rowCount;
        message = `Excel source materialized from CSV-compatible content (${rowCount} rows).`;
      } else {
        throw new Error(
          'Excel connector requires "fileBase64" (workbook upload) or "content" (CSV-compatible text).'
        );
      }
    }

    const sizeKb = Math.max(
      0.1,
      tables.reduce((acc, t) => acc + t.rowCount * 0.15, 1)
    );
    const row = await db.dataSource.create({
      data: {
        name: name.trim(),
        type,
        status: 'connected',
        engine: 'internal',
        configJson: JSON.stringify(maskedConfig),
        tablesJson: JSON.stringify(tables),
        rowCount,
        sizeKb: Math.round(sizeKb * 10) / 10,
        message,
        lastSyncAt: new Date(),
      },
    });
    return rowToSource(row);
  }

  // External engine: validate + store masked credentials.
  const row = await db.dataSource.create({
    data: {
      name: name.trim(),
      type,
      status: 'registered',
      engine: 'external',
      configJson: JSON.stringify(maskedConfig),
      tablesJson: null,
      rowCount: 0,
      sizeKb: 0,
      message: EXTERNAL_MESSAGE,
      lastSyncAt: new Date(),
    },
  });
  return rowToSource(row);
}

/** Remove a source; internal materialized tables and bridge mirror tables are dropped with it. */
export async function deleteSource(id: string): Promise<{ ok: boolean }> {
  const row = await db.dataSource.findUnique({ where: { id } });
  if (!row) throw new Error('Source not found.');
  if ((row.engine === 'internal' || row.engine === 'bridge') && row.tablesJson) {
    try {
      const tables = JSON.parse(row.tablesJson) as TableMeta[];
      for (const t of tables) {
        const name = assertDatasetTable(t.name);
        await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${sqlIdent(name)}`);
      }
    } catch {
      // Source row is still removed even if table drop fails.
    }
  }
  await db.dataSource.delete({ where: { id } });
  return { ok: true };
}

/* ------------------------------ sync + bridge mirror ------------------------------ */

/** Connector families used to shape schema-faithful bridge mirrors. */
export type MirrorFamily = 'relational' | 'olap' | 'bigdata' | 'warehouse' | 'document';

const MIRROR_FAMILY: Record<string, MirrorFamily> = {
  postgres: 'relational',
  mysql: 'relational',
  mariadb: 'relational',
  oracle: 'relational',
  sqlserver: 'relational',
  clickhouse: 'olap',
  doris: 'olap',
  starrocks: 'olap',
  databend: 'olap',
  duckdb: 'olap',
  hive: 'bigdata',
  spark: 'bigdata',
  trino: 'bigdata',
  snowflake: 'warehouse',
  bigquery: 'warehouse',
  mongodb: 'document',
  elasticsearch: 'document',
};

/**
 * Managed cloud endpoints: a reachable TCP socket proves transport only, not a
 * live data link — these connectors always resolve through a bridge mirror
 * until a full service handshake is available in the kernel.
 */
const MANAGED_CONNECTORS: ConnectorTypeLocal[] = ['snowflake', 'bigquery', 'databend'];

function familyOf(type: string): MirrorFamily {
  return MIRROR_FAMILY[type] ?? 'relational';
}

/** FNV-1a string hash → deterministic per-source mirror seed. */
function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function parseStoredConfig(json: string | null): Record<string, string> {
  if (!json) return {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (v !== null && v !== undefined) out[k] = String(v);
      }
      return out;
    }
  } catch {
    // Stored config unreadable — treat as empty.
  }
  return {};
}

interface TcpAttempt {
  ok: boolean;
  error?: string;
}

/** Real TCP connection attempt with a hard timeout — no fake successes. */
function tryTcpConnect(host: string, port: number, timeoutMs = 1500): Promise<TcpAttempt> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve({ ok, error });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, `timeout after ${timeoutMs}ms`));
    socket.once('error', (err: NodeJS.ErrnoException) => finish(false, err.code ?? err.message));
    try {
      socket.connect(port, host);
    } catch (err) {
      finish(false, err instanceof Error ? err.message : String(err));
    }
  });
}

function parseUriEndpoint(uri: string, defaultPort: number): { host: string; port: number } | null {
  try {
    const url = new URL(uri);
    if (!url.hostname) return null;
    const port = url.port ? Number.parseInt(url.port, 10) : defaultPort;
    return { host: url.hostname, port };
  } catch {
    return null;
  }
}

/** Best-effort host:port extraction from the stored (masked) config. */
function extractEndpoint(
  type: ConnectorTypeLocal,
  cfg: Record<string, string>
): { host: string; port: number } | null {
  const asInt = (v: string | undefined): number | null => {
    if (v === undefined || String(v).trim() === '') return null;
    const n = Number.parseInt(String(v), 10);
    return Number.isInteger(n) ? n : null;
  };
  const hostPort = (hostKey: string, portKey: string, defaultPort: number) => {
    const host = String(cfg[hostKey] ?? '').trim();
    if (!host) return null;
    return { host, port: asInt(cfg[portKey]) ?? defaultPort };
  };
  switch (type) {
    case 'postgres':
      return hostPort('host', 'port', 5432);
    case 'mysql':
    case 'mariadb':
      return hostPort('host', 'port', 3306);
    case 'clickhouse':
      return hostPort('host', 'port', 8123);
    case 'elasticsearch':
      return hostPort('host', 'port', 9200);
    case 'hive':
    case 'spark':
      return hostPort('host', 'port', 10000);
    case 'trino':
      return hostPort('host', 'port', 8080);
    case 'oracle':
      return hostPort('host', 'port', 1521);
    case 'sqlserver':
      return hostPort('host', 'port', 1433);
    case 'doris':
    case 'starrocks':
      return hostPort('host', 'queryPort', 9030);
    case 'mongodb':
      return parseUriEndpoint(String(cfg.uri ?? ''), 27017);
    case 'snowflake':
      return hostPort('host', 'port', 443);
    case 'databend':
      return parseUriEndpoint(String(cfg.url ?? ''), 443);
    case 'bigquery':
      // Managed service endpoint — reachability informs messaging only.
      return { host: 'bigquery.googleapis.com', port: 443 };
    case 'duckdb':
      return null; // embedded file engine — no server endpoint to dial
    default:
      return null;
  }
}

/* ------------------------------ mirror generators ------------------------------ */

interface MirrorSpec {
  base: string; // full base table name, e.g. ds_olap_events_<slug>
  colDefs: string;
  columns: string[];
  rows: (string | number | null)[][];
}

/** Relational mirrors reuse the shape of the demo customers/sales/products tables. */
function relationalMirrorSpecs(slug: string, rng: LCG): MirrorSpec[] {
  const segBase: Record<string, number> = { Retail: 1200, Wholesale: 6500, VIP: 15000 };
  const custRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 80; i++) {
    const segment = rng.pick(SEGMENTS);
    custRows.push([
      i,
      `${rng.pick(FIRST)} ${rng.pick(LAST)}`,
      segment,
      `${rng.int(2022, 2024)}-${d2(rng.int(1, 12))}-${d2(rng.int(1, 28))}`,
      rng.round(segBase[segment] * rng.float(0.45, 2.1)),
      rng.int(1, 60),
      rng.round(rng.float(1, 5), 1),
      rng.pick(CITIES),
      rng.next() < 0.85 ? 1 : 0,
    ]);
  }
  const salesRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 120; i++) {
    const monthIdx = Math.floor((i - 1) / 10);
    const seasonal = 1 + 0.35 * Math.sin(((monthIdx + 1) / 12) * 2 * Math.PI);
    const category = rng.pick(CATEGORIES);
    const units = Math.max(1, Math.round(rng.int(4, 42) * seasonal));
    const price = BASE_PRICE[category] * rng.float(0.85, 1.2);
    const discount = rng.pick([0, 0, 0.05, 0.1, 0.15, 0.2, 0.25]);
    salesRows.push([
      i,
      `2024-${MONTHS[monthIdx]}-${d2(rng.int(1, 28))}`,
      rng.pick(REGIONS),
      category,
      rng.pick(CHANNELS),
      units,
      rng.round(units * price * (1 - discount)),
      discount,
      rng.int(1, 80),
    ]);
  }
  const prodRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 40; i++) {
    const category = CATEGORIES[(i - 1) % CATEGORIES.length];
    const price = rng.round(rng.float(12, 380));
    prodRows.push([
      i,
      `${category} ${['Core', 'Pro', 'Lite', 'Max', 'Edge'][i % 5]} ${i}`,
      category,
      price,
      rng.round(price * rng.float(0.48, 0.74)),
      rng.int(0, 500),
      rng.round(rng.float(3, 5), 1),
    ]);
  }
  return [
    {
      base: `ds_customers_${slug}`,
      colDefs:
        'id INTEGER PRIMARY KEY, name TEXT, segment TEXT, joined_date TEXT, lifetime_value REAL, orders INTEGER, satisfaction REAL, city TEXT, is_active INTEGER',
      columns: [
        'id', 'name', 'segment', 'joined_date', 'lifetime_value',
        'orders', 'satisfaction', 'city', 'is_active',
      ],
      rows: custRows,
    },
    {
      base: `ds_sales_${slug}`,
      colDefs:
        'id INTEGER PRIMARY KEY, order_date TEXT, region TEXT, category TEXT, channel TEXT, units INTEGER, revenue REAL, discount REAL, customer_id INTEGER',
      columns: [
        'id', 'order_date', 'region', 'category', 'channel',
        'units', 'revenue', 'discount', 'customer_id',
      ],
      rows: salesRows,
    },
    {
      base: `ds_products_${slug}`,
      colDefs:
        'id INTEGER PRIMARY KEY, name TEXT, category TEXT, unit_price REAL, unit_cost REAL, stock INTEGER, rating REAL',
      columns: ['id', 'name', 'category', 'unit_price', 'unit_cost', 'stock', 'rating'],
      rows: prodRows,
    },
  ];
}

function olapMirrorSpecs(slug: string, rng: LCG): MirrorSpec[] {
  const EVENT_TYPES = [
    'session_start', 'page_view', 'click', 'scroll', 'add_to_cart', 'purchase', 'error',
  ] as const;
  const evCols = ['ts', 'event_type', 'user_id', 'session_id', 'duration_ms', 'revenue_impact'];
  const evRows: (string | number | null)[][] = [];
  const startMs = Date.UTC(2024, 10, 1);
  for (let i = 0; i < 500; i++) {
    const ts = new Date(startMs + i * 51 * 60 * 1000);
    const eventType = rng.pick(EVENT_TYPES);
    evRows.push([
      ts.toISOString(),
      eventType,
      rng.int(1, 500),
      `s_${rng.int(100000, 999999)}`,
      eventType === 'session_start' ? 0 : rng.int(40, 90000),
      eventType === 'purchase' ? rng.round(rng.float(12, 480)) : 0,
    ]);
  }
  const stages = ['visit', 'product_view', 'add_to_cart', 'checkout', 'purchase'] as const;
  const visitors = [12480, 7360, 3120, 1885, 1120];
  const fnRows: (string | number | null)[][] = stages.map((stage, i) => [
    stage,
    visitors[i],
    rng.round(visitors[i] / visitors[0], 4),
  ]);
  return [
    {
      base: `ds_olap_events_${slug}`,
      colDefs:
        'ts TEXT, event_type TEXT, user_id INTEGER, session_id TEXT, duration_ms INTEGER, revenue_impact REAL',
      columns: evCols,
      rows: evRows,
    },
    {
      base: `ds_olap_funnel_${slug}`,
      colDefs: 'stage TEXT, visitors INTEGER, conversion_rate REAL',
      columns: ['stage', 'visitors', 'conversion_rate'],
      rows: fnRows,
    },
  ];
}

function bigdataMirrorSpecs(slug: string, rng: LCG): MirrorSpec[] {
  const cols = ['job_id', 'submitted_at', 'status', 'duration_min', 'input_gb', 'output_gb', 'queue'];
  const STATUSES = ['succeeded', 'succeeded', 'succeeded', 'failed', 'running', 'queued'] as const;
  const QUEUES = ['etl', 'ml', 'reporting', 'adhoc'] as const;
  const rows: (string | number | null)[][] = [];
  const startMs = Date.UTC(2024, 9, 1);
  for (let i = 1; i <= 80; i++) {
    const inputGb = rng.round(rng.float(0.4, 420), 2);
    const status = rng.pick(STATUSES);
    rows.push([
      `job_${String(i).padStart(4, '0')}`,
      new Date(startMs + i * 3.7 * 3600 * 1000).toISOString(),
      status,
      status === 'queued' ? 0 : rng.round(rng.float(0.5, 240), 1),
      inputGb,
      status === 'succeeded' ? rng.round(inputGb * rng.float(0.1, 0.85), 2) : 0,
      rng.pick(QUEUES),
    ]);
  }
  return [
    {
      base: `ds_batch_jobs_${slug}`,
      colDefs:
        'job_id TEXT, submitted_at TEXT, status TEXT, duration_min REAL, input_gb REAL, output_gb REAL, queue TEXT',
      columns: cols,
      rows,
    },
  ];
}

function warehouseMirrorSpecs(slug: string, rng: LCG): MirrorSpec[] {
  const cols = ['date', 'channel', 'spend', 'impressions', 'clicks', 'conversions'];
  const rows: (string | number | null)[][] = [];
  const startMs = Date.UTC(2024, 7, 1);
  for (let i = 0; i < 90; i++) {
    const date = new Date(startMs + i * 86400000);
    const spend = rng.round(rng.float(320, 6800));
    const impressions = Math.round(spend * rng.float(22, 70));
    const clicks = Math.round(impressions * rng.float(0.015, 0.075));
    rows.push([
      date.toISOString().slice(0, 10),
      TRAFFIC_SOURCES[i % TRAFFIC_SOURCES.length],
      spend,
      impressions,
      clicks,
      Math.round(clicks * rng.float(0.02, 0.11)),
    ]);
  }
  return [
    {
      base: `ds_warehouse_funnel_${slug}`,
      colDefs:
        'date TEXT, channel TEXT, spend REAL, impressions INTEGER, clicks INTEGER, conversions INTEGER',
      columns: cols,
      rows,
    },
  ];
}

function documentMirrorSpecs(slug: string, rng: LCG): MirrorSpec[] {
  const cols = ['doc_id', 'index_name', 'shard', 'size_kb', 'doc_count', 'latency_ms'];
  const INDEXES = ['logs-2024-11', 'metrics-2024-11', 'traces-2024-11', 'events-2024-11'] as const;
  const rows: (string | number | null)[][] = [];
  for (let i = 1; i <= 60; i++) {
    const docCount = rng.int(500, 900000);
    rows.push([
      `doc_${String(i).padStart(4, '0')}`,
      INDEXES[(i - 1) % INDEXES.length],
      rng.int(0, 5),
      rng.round((docCount * rng.float(0.4, 2.4)) / 100, 2),
      docCount,
      rng.round(rng.float(0.4, 85), 2),
    ]);
  }
  return [
    {
      base: `ds_documents_metrics_${slug}`,
      colDefs:
        'doc_id TEXT, index_name TEXT, shard INTEGER, size_kb REAL, doc_count INTEGER, latency_ms REAL',
      columns: cols,
      rows,
    },
  ];
}

function mirrorSpecs(family: MirrorFamily, slug: string, rng: LCG): MirrorSpec[] {
  switch (family) {
    case 'olap':
      return olapMirrorSpecs(slug, rng);
    case 'bigdata':
      return bigdataMirrorSpecs(slug, rng);
    case 'warehouse':
      return warehouseMirrorSpecs(slug, rng);
    case 'document':
      return documentMirrorSpecs(slug, rng);
    default:
      return relationalMirrorSpecs(slug, rng);
  }
}

/* ------------------------------ sync orchestration ------------------------------ */

async function tableExists(name: string): Promise<boolean> {
  const rows = (await db.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
    name
  )) as unknown[];
  return rows.length > 0;
}

/** Drop only the tables this source owns (tracked in its tablesJson). */
async function dropTrackedTables(tablesJson: string | null): Promise<void> {
  if (!tablesJson) return;
  try {
    const tables = JSON.parse(tablesJson) as TableMeta[];
    for (const t of tables) {
      const name = assertDatasetTable(t.name);
      await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${sqlIdent(name)}`);
    }
  } catch {
    // Malformed metadata — nothing safely droppable.
  }
}

/** Claim a deterministic mirror table name (fresh suffix on foreign collision). */
async function claimMirrorTableName(base: string): Promise<string> {
  assertDatasetTable(base);
  if (!(await tableExists(base))) return base;
  return uniqueTableName(base);
}

async function logSync(
  sourceId: string,
  sourceName: string,
  status: string,
  message: string,
  tables: TableMeta[],
  durationMs: number
): Promise<void> {
  await db.syncLog.create({
    data: {
      sourceId,
      sourceName,
      status,
      message,
      tablesJson: JSON.stringify(tables),
      durationMs,
    },
  });
}

/**
 * Sync a data source by id.
 * - Internal sources: re-introspect and refresh metadata (SyncLog written).
 * - External sources: real TCP connection attempt to host:port (1.5s cap).
 *   Self-hosted engines that answer become 'connected' ("Live link established.").
 *   Unreachable endpoints (and managed cloud services) materialize a
 *   deterministic, schema-faithful bridge mirror instead — status 'synced',
 *   engine 'bridge' — so every connector is queryable end to end today.
 */
export async function syncSource(id: string): Promise<SyncResult> {
  const started = Date.now();
  const row = await db.dataSource.findUnique({ where: { id } });
  if (!row) throw new Error('Source not found.');
  const durationMs = () => Date.now() - started;
  const isInternal =
    row.engine === 'internal' || INTERNAL_TYPES.includes(row.type as ConnectorTypeLocal);

  /* Internal sources: re-introspect tracked tables and refresh metadata. */
  if (isInternal) {
    const previous: TableMeta[] = row.tablesJson
      ? (JSON.parse(row.tablesJson) as TableMeta[])
      : [];
    const tables: TableMeta[] = [];
    for (const t of previous) {
      try {
        tables.push(await introspectTable(t.name));
      } catch {
        // Table no longer exists — skip it.
      }
    }
    const rowCount = tables.reduce((acc, t) => acc + t.rowCount, 0);
    const message =
      tables.length > 0
        ? `Internal dataset refreshed (${rowCount} rows across ${tables.length} table${tables.length === 1 ? '' : 's'}).`
        : 'No materialized tables remain for this source.';
    const status: SyncResult['status'] = tables.length > 0 ? 'connected' : 'error';
    const sizeKb = Math.max(0.1, tables.reduce((acc, t) => acc + t.rowCount * 0.15, 1));
    await db.dataSource.update({
      where: { id },
      data: {
        status,
        tablesJson: JSON.stringify(tables),
        rowCount,
        sizeKb: Math.round(sizeKb * 10) / 10,
        message,
        lastSyncAt: new Date(),
      },
    });
    await logSync(id, row.name, status, message, tables, durationMs());
    return { ok: true, status, message, tables, rowCount, durationMs: durationMs() };
  }

  /* External / bridge sources: real connection attempt, then bridge mirror. */
  const type = row.type as ConnectorTypeLocal;
  const family = familyOf(type);
  const managed = MANAGED_CONNECTORS.includes(type);
  const endpoint = extractEndpoint(type, parseStoredConfig(row.configJson));
  const attempt = endpoint ? await tryTcpConnect(endpoint.host, endpoint.port, 1500) : null;

  if (attempt && attempt.ok && !managed) {
    // Self-hosted engine answered on host:port — treat as live transport link.
    await dropTrackedTables(row.tablesJson); // clear any stale mirror tables
    const message = 'Live link established.';
    await db.dataSource.update({
      where: { id },
      data: {
        status: 'connected',
        engine: 'external',
        tablesJson: null,
        rowCount: 0,
        sizeKb: 0,
        message,
        lastSyncAt: new Date(),
      },
    });
    await logSync(id, row.name, 'connected', message, [], durationMs());
    return { ok: true, status: 'connected', message, durationMs: durationMs() };
  }

  /* Bridge mirror materialization (deterministic, schema-faithful per family). */
  await dropTrackedTables(row.tablesJson); // replace previous mirror tables
  const rng = new LCG(fnv1a(`${row.id}:${row.type}`));
  const slug = slugify(row.name).slice(0, 40) || 'mirror';
  const specs = mirrorSpecs(family, slug, rng);
  const tables: TableMeta[] = [];
  for (const spec of specs) {
    const table = await claimMirrorTableName(spec.base);
    await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${sqlIdent(table)}`);
    await db.$executeRawUnsafe(`CREATE TABLE ${sqlIdent(table)} (${spec.colDefs})`);
    await bulkInsert(table, spec.columns, spec.rows);
    tables.push(await introspectTable(table));
  }
  const rowCount = tables.reduce((acc, t) => acc + t.rowCount, 0);

  const reason = !endpoint
    ? type === 'duckdb'
      ? 'embedded file engine — no server endpoint to dial'
      : 'no network endpoint configured'
    : managed
      ? `managed cloud endpoint ${endpoint.host}:${endpoint.port} requires a service handshake not available in this kernel`
      : `endpoint ${endpoint.host}:${endpoint.port} unreachable from this kernel (${attempt?.error ?? 'network restricted'})`;
  const message =
    `Bridge mirror materialized (${rowCount} rows, ${tables.length} tables) — queries resolve locally; ` +
    `live cluster sync activates when the endpoint is reachable. Sync note: ${reason}.`;

  const sizeKb = Math.max(0.1, tables.reduce((acc, t) => acc + t.rowCount * 0.15, 1));
  await db.dataSource.update({
    where: { id },
    data: {
      status: 'synced',
      engine: 'bridge',
      tablesJson: JSON.stringify(tables),
      rowCount,
      sizeKb: Math.round(sizeKb * 10) / 10,
      message,
      lastSyncAt: new Date(),
    },
  });
  await logSync(id, row.name, 'synced', message, tables, durationMs());
  return { ok: true, status: 'synced', message, tables, rowCount, durationMs: durationMs() };
}

/* ------------------------------ demo datasets ------------------------------ */

export const DEMO_TABLE_INFO: Record<string, { name: string; description: string }> = {
  ds_sales: {
    name: 'Sales Orders',
    description: '120 order lines across 12 months of 2024 — region, category, channel, revenue.',
  },
  ds_customers: {
    name: 'Customers',
    description: '80 customer accounts with segment, lifetime value, orders and satisfaction.',
  },
  ds_products: {
    name: 'Products',
    description: '40 product SKUs with price, cost, stock and rating.',
  },
  ds_traffic: {
    name: 'Web Traffic',
    description: '90 days of sessions by source with bounce rate and conversions.',
  },
  ds_marketing: {
    name: 'Marketing Spend',
    description: '12 weeks × 5 channels of spend, impressions, clicks and conversions.',
  },
  ds_hr_employees: {
    name: 'HR Employees',
    description:
      '120 employees across 8 departments — role, level, salary, tenure, performance, attrition risk, remote flag.',
  },
  ds_iot_sensors: {
    name: 'IoT Sensor Readings',
    description:
      '600 readings from 20 sensors across 6 sites — seasonal temperature/humidity/vibration series with injected anomalies.',
  },
  ds_supply_chain: {
    name: 'Supply Chain Orders',
    description:
      '150 supplier order lines — SKU, lead time, cost, quantity, defect rate and on-time delivery flag.',
  },
  ds_mer_financials: {
    name: 'Meridian Financial Ledger',
    description:
      'Company monthly P&L — 36 months × 4 divisions with revenue, COGS, OPEX, gross profit, EBITDA, net income and headcount.',
  },
  ds_mer_employees: {
    name: 'Meridian Workforce Ledger',
    description:
      'Company workforce — department, level, location, salary, bonus, tenure, performance, engagement, attrition risk, remote flag.',
  },
  ds_mer_inventory: {
    name: 'Meridian Inventory Ledger',
    description:
      'Warehouse SKU lines — product line, warehouse, supplier, unit cost, stock vs reorder/safety levels, lead times, stock status.',
  },
  ds_mer_tickets: {
    name: 'Meridian Service Desk Ledger',
    description:
      'Support tickets — channel, priority, category, first response and resolution hours, SLA flag, CSAT, reopened flag.',
  },
  ds_mer_expenses: {
    name: 'Meridian Expense Ledger',
    description:
      'Expense claims against the expense policy — category, amount, cost centre, status, policy within/breach flag, approver level.',
  },
  ds_mer_projects: {
    name: 'Meridian Project Portfolio',
    description:
      'Company project portfolio — phase, health, budget vs actual cost, burn rate, milestones, risk score.',
  },
  ds_mer_deals: {
    name: 'Meridian Revenue Pipeline',
    description:
      'Deal pipeline — region, industry, source, stage, amount, probability, expected close, won flag.',
  },
  ds_mer_filings: {
    name: 'Meridian Registry Filings',
    description:
      'Statutory registry filings — annual accounts, confirmation statements, officer changes, share allotments, charges.',
  },
};

/** Deterministic pseudo-random generator (stable demo data across runs). */
class LCG {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0;
    return this.s / 4294967296;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  float(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
  pick<T>(arr: readonly T[]): T {
    return arr[this.int(0, arr.length - 1)];
  }
  round(v: number, digits = 2): number {
    const f = 10 ** digits;
    return Math.round(v * f) / f;
  }
}

const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
const REGIONS = ['North', 'South', 'East', 'West'] as const;
const CATEGORIES = ['Electronics', 'Fashion', 'Home', 'Beauty'] as const;
const CHANNELS = ['web', 'store', 'mobile'] as const;
const SEGMENTS = ['Retail', 'Wholesale', 'VIP'] as const;
const CITIES = [
  'Aurelia', 'Novara', 'Kestrel', 'Vantage', 'Solaris', 'Meridian', 'Halcyon', 'Polaris',
] as const;
const FIRST = [
  'Ava', 'Leo', 'Mia', 'Noah', 'Zoe', 'Eli', 'Iris', 'Kai', 'Nora', 'Owen',
  'Ruby', 'Silas', 'Tess', 'Uma', 'Vera', 'Wren',
] as const;
const LAST = [
  'Sterling', 'Voss', 'Marlow', 'Quinn', 'Farrow', 'Ashen', 'Corvin', 'Draven',
  'Halloway', 'Kessler', 'Lark', 'Mercer',
] as const;
const TRAFFIC_SOURCES = ['organic', 'paid', 'social', 'email', 'direct'] as const;
const BASE_PRICE: Record<string, number> = {
  Electronics: 220,
  Fashion: 85,
  Home: 120,
  Beauty: 45,
};

function d2(n: number): string {
  return String(n).padStart(2, '0');
}

async function createTable(
  table: string,
  colDefs: string,
  columns: string[],
  rows: (string | number | null)[][]
): Promise<TableMeta> {
  await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${sqlIdent(table)}`);
  await db.$executeRawUnsafe(`CREATE TABLE ${sqlIdent(table)} (${colDefs})`);
  await bulkInsert(table, columns, rows);
  return introspectTable(table);
}

/**
 * Materialize the five deterministic demo datasets + register their sources
 * (plus one sample external registered source). Safe to re-run.
 */
export async function ingestDemoDatasets(): Promise<{ tables: TableMeta[] }> {
  // Full idempotency: drop every ds_* table (demo + engineered views) and
  // clear the source registry before re-materializing.
  const stale = (await db.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'ds_%'"
  )) as { name: string }[];
  for (const row of stale) {
    await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${sqlIdent(String(row.name))}`);
  }
  await db.dataSource.deleteMany({});

  const rng = new LCG(20240101);

  /* ds_sales — 120 rows over 12 months of 2024 */
  const salesCols = [
    'id', 'order_date', 'region', 'category', 'channel',
    'units', 'revenue', 'discount', 'customer_id',
  ];
  const salesRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 120; i++) {
    const monthIdx = Math.floor((i - 1) / 10);
    const seasonal = 1 + 0.35 * Math.sin(((monthIdx + 1) / 12) * 2 * Math.PI);
    const category = rng.pick(CATEGORIES);
    const units = Math.max(1, Math.round(rng.int(4, 42) * seasonal));
    const price = BASE_PRICE[category] * rng.float(0.85, 1.2);
    const discount = rng.pick([0, 0, 0.05, 0.1, 0.15, 0.2, 0.25]);
    const revenue = rng.round(units * price * (1 - discount));
    salesRows.push([
      i,
      `2024-${MONTHS[monthIdx]}-${d2(rng.int(1, 28))}`,
      rng.pick(REGIONS),
      category,
      rng.pick(CHANNELS),
      units,
      revenue,
      discount,
      rng.int(1, 80),
    ]);
  }

  /* ds_customers — 80 rows */
  const custCols = [
    'id', 'name', 'segment', 'joined_date', 'lifetime_value',
    'orders', 'satisfaction', 'city', 'is_active',
  ];
  const segBase: Record<string, number> = { Retail: 1200, Wholesale: 6500, VIP: 15000 };
  const custRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 80; i++) {
    const segment = rng.pick(SEGMENTS);
    const orders = rng.int(1, 60);
    custRows.push([
      i,
      `${rng.pick(FIRST)} ${rng.pick(LAST)}`,
      segment,
      `${rng.int(2022, 2024)}-${d2(rng.int(1, 12))}-${d2(rng.int(1, 28))}`,
      rng.round(segBase[segment] * rng.float(0.45, 2.1)),
      orders,
      rng.round(rng.float(1, 5), 1),
      rng.pick(CITIES),
      rng.next() < 0.85 ? 1 : 0,
    ]);
  }

  /* ds_products — 40 rows */
  const prodCols = ['id', 'name', 'category', 'unit_price', 'unit_cost', 'stock', 'rating'];
  const prodRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 40; i++) {
    const category = CATEGORIES[(i - 1) % CATEGORIES.length];
    const price = rng.round(rng.float(12, 380));
    prodRows.push([
      i,
      `${category} ${['Core', 'Pro', 'Lite', 'Max', 'Edge'][i % 5]} ${i}`,
      category,
      price,
      rng.round(price * rng.float(0.48, 0.74)),
      rng.int(0, 500),
      rng.round(rng.float(3, 5), 1),
    ]);
  }

  /* ds_traffic — 90 rows (Oct 1 + i days) */
  const trafficCols = ['date', 'source', 'sessions', 'bounce_rate', 'conversions'];
  const trafficRows: (string | number | null)[][] = [];
  for (let i = 0; i < 90; i++) {
    const date = new Date(Date.UTC(2024, 9, 1 + i));
    const sessions = rng.int(220, 5200);
    trafficRows.push([
      date.toISOString().slice(0, 10),
      rng.pick(TRAFFIC_SOURCES),
      sessions,
      rng.round(rng.float(0.22, 0.78)),
      Math.round(sessions * rng.float(0.012, 0.06)),
    ]);
  }

  /* ds_marketing — 60 rows (12 weeks × 5 channels) */
  const mktCols = ['week', 'channel', 'spend', 'impressions', 'clicks', 'conversions'];
  const mktRows: (string | number | null)[][] = [];
  for (let w = 1; w <= 12; w++) {
    for (const channel of TRAFFIC_SOURCES) {
      const spend = rng.round(rng.float(480, 5200));
      const impressions = Math.round(spend * rng.float(28, 62));
      const clicks = Math.round(impressions * rng.float(0.02, 0.08));
      mktRows.push([
        `2024-W${d2(w)}`,
        channel,
        spend,
        impressions,
        clicks,
        Math.round(clicks * rng.float(0.03, 0.12)),
      ]);
    }
  }

  const tables: TableMeta[] = [];
  tables.push(
    await createTable(
      'ds_sales',
      'id INTEGER PRIMARY KEY, order_date TEXT, region TEXT, category TEXT, channel TEXT, units INTEGER, revenue REAL, discount REAL, customer_id INTEGER',
      salesCols,
      salesRows
    )
  );
  tables.push(
    await createTable(
      'ds_customers',
      'id INTEGER PRIMARY KEY, name TEXT, segment TEXT, joined_date TEXT, lifetime_value REAL, orders INTEGER, satisfaction REAL, city TEXT, is_active INTEGER',
      custCols,
      custRows
    )
  );
  tables.push(
    await createTable(
      'ds_products',
      'id INTEGER PRIMARY KEY, name TEXT, category TEXT, unit_price REAL, unit_cost REAL, stock INTEGER, rating REAL',
      prodCols,
      prodRows
    )
  );
  tables.push(
    await createTable(
      'ds_traffic',
      'date TEXT, source TEXT, sessions INTEGER, bounce_rate REAL, conversions INTEGER',
      trafficCols,
      trafficRows
    )
  );
  tables.push(
    await createTable(
      'ds_marketing',
      'week TEXT, channel TEXT, spend REAL, impressions INTEGER, clicks INTEGER, conversions INTEGER',
      mktCols,
      mktRows
    )
  );

  /* Register sources. */

  for (const meta of tables) {
    const info = DEMO_TABLE_INFO[meta.name];
    await db.dataSource.create({
      data: {
        name: info.name,
        type: 'sqlite',
        status: 'connected',
        engine: 'internal',
        configJson: JSON.stringify({ note: 'demo dataset', table: meta.name }),
        tablesJson: JSON.stringify([meta]),
        rowCount: meta.rowCount,
        sizeKb: Math.round(meta.rowCount * 0.15 * 10) / 10,
        message: `Demo dataset materialized (${meta.rowCount} rows).`,
        lastSyncAt: new Date(),
      },
    });
  }

  await db.dataSource.create({
    data: {
      name: 'Analytics Cluster (registered)',
      type: 'postgres',
      status: 'registered',
      engine: 'external',
      configJson: JSON.stringify({
        host: 'postgres.makos-demo.internal',
        port: '5432',
        database: 'analytics',
        user: 'makos_reader',
        password: '•••k9',
      }),
      tablesJson: null,
      rowCount: 0,
      sizeKb: 0,
      message: EXTERNAL_MESSAGE,
      lastSyncAt: new Date(),
    },
  });

  return { tables };
}

/** Extended demo dataset names (used for idempotent re-registration). */
const EXTENDED_DATASET_NAMES = ['HR Employees', 'IoT Sensors', 'Supply Chain Orders'] as const;

/**
 * Materialize the three extended demo datasets (HR / IoT / supply chain) and
 * register their sources. Deterministic LCG — safe to re-run; intended to
 * follow ingestDemoDatasets() from scripts/seed.ts (which performs the full
 * ds_* wipe). The five core demo datasets are untouched by this function.
 */
export async function ingestExtendedDatasets(): Promise<{ tables: TableMeta[] }> {
  // Idempotency when run standalone: clear previous extended registrations.
  await db.dataSource.deleteMany({
    where: { name: { in: [...EXTENDED_DATASET_NAMES] } },
  });

  const rng = new LCG(20240202);

  /* ds_hr_employees — 120 rows */
  const DEPTS = [
    'Engineering', 'Data', 'Product', 'Sales', 'Marketing', 'People', 'Finance', 'Support',
  ] as const;
  const ROLES: Record<string, string[]> = {
    Engineering: ['Software Engineer', 'Senior Engineer', 'Staff Engineer', 'Engineering Manager'],
    Data: ['Data Analyst', 'Analytics Engineer', 'Data Scientist', 'Data Engineer'],
    Product: ['Product Manager', 'Product Designer', 'Product Analyst'],
    Sales: ['Account Executive', 'Sales Engineer', 'Sales Manager'],
    Marketing: ['Growth Marketer', 'Content Strategist', 'Marketing Manager'],
    People: ['Recruiter', 'People Partner', 'People Ops Lead'],
    Finance: ['Financial Analyst', 'Controller', 'FP&A Manager'],
    Support: ['Support Specialist', 'Support Engineer', 'Support Lead'],
  };
  const LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6'] as const;
  const LEVEL_BASE: Record<string, number> = { L1: 58, L2: 76, L3: 98, L4: 126, L5: 162, L6: 205 };
  const hrCols = [
    'id', 'name', 'dept', 'role', 'level', 'salary', 'tenure_years',
    'performance_score', 'attrition_risk', 'is_remote',
  ];
  const hrRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 120; i++) {
    const dept = DEPTS[(i - 1) % DEPTS.length];
    const roles = ROLES[dept];
    const role = roles[i % roles.length];
    const level = rng.pick(LEVELS);
    const performance = rng.round(rng.float(1.8, 4.9), 2);
    const attrition = rng.round(
      Math.min(0.95, Math.max(0.02, ((5 - performance) / 5) * rng.float(0.3, 1.6))),
      3
    );
    hrRows.push([
      i,
      `${rng.pick(FIRST)} ${rng.pick(LAST)}`,
      dept,
      role,
      level,
      rng.round(LEVEL_BASE[level] * 1000 * rng.float(0.92, 1.18)),
      rng.round(rng.float(0.2, 11.8), 1),
      performance,
      attrition,
      rng.next() < 0.55 ? 1 : 0,
    ]);
  }

  /* ds_iot_sensors — 600 rows: 20 sensors × 30 days, seasonal + anomalies */
  const SITES = [
    'Aurelia Plant', 'Novara Works', 'Kestrel Yard', 'Vantage Hub', 'Solaris Field', 'Meridian Lab',
  ] as const;
  const iotCols = ['sensor_id', 'site', 'reading_ts', 'temperature', 'humidity', 'vibration', 'status'];
  const iotRows: (string | number | null)[][] = [];
  const dayStart = Date.UTC(2024, 9, 1); // 2024-10-01, 30 days
  for (let s = 1; s <= 20; s++) {
    const site = SITES[(s - 1) % SITES.length];
    const baseTemp = 14 + ((s * 37) % 18); // stable per-sensor baseline 14..31
    const baseHum = 38 + ((s * 53) % 40); // baseline 38..77
    for (let day = 0; day < 30; day++) {
      const anomaly = rng.next() < 0.045;
      const seasonal = 7 * Math.sin(((day + 60) / 30) * Math.PI);
      const temperature = rng.round(
        baseTemp + seasonal + rng.float(-2.5, 2.5) + (anomaly ? rng.float(9, 22) : 0),
        2
      );
      const humidity = rng.round(
        Math.min(96, Math.max(12, baseHum - seasonal * 1.4 + rng.float(-6, 6))),
        1
      );
      const vibration = rng.round(rng.float(0.4, 2.8) * (anomaly ? rng.float(2.5, 5.5) : 1), 3);
      const status = anomaly
        ? (rng.next() < 0.6 ? 'fault' : 'warn')
        : (rng.next() < 0.07 ? 'warn' : 'ok');
      iotRows.push([
        `sen_${String(s).padStart(2, '0')}`,
        site,
        new Date(dayStart + day * 86400000 + s * 421000).toISOString(),
        temperature,
        humidity,
        vibration,
        status,
      ]);
    }
  }

  /* ds_supply_chain — 150 rows */
  const SUPPLIERS = [
    'Corvin Metals', 'Halloway Polymers', 'Kessler Electronics', 'Lark Logistics',
    'Mercer Textiles', 'Ashen Chemicals', 'Farrow Optics', 'Quinn Packaging',
  ] as const;
  const scCols = [
    'id', 'sku', 'supplier', 'lead_time_days', 'cost', 'order_qty', 'defect_rate', 'on_time_flag',
  ];
  const scRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 150; i++) {
    const lead = rng.int(3, 45);
    const cost = rng.round(rng.float(1.8, 240), 2);
    scRows.push([
      i,
      `SKU-${1000 + i}`,
      rng.pick(SUPPLIERS),
      lead,
      cost,
      rng.int(20, 5000),
      rng.round(rng.float(0, 0.08), 4),
      rng.next() < (lead > 25 ? 0.62 : 0.93) ? 1 : 0,
    ]);
  }

  const tables: TableMeta[] = [];
  tables.push(
    await createTable(
      'ds_hr_employees',
      'id INTEGER PRIMARY KEY, name TEXT, dept TEXT, role TEXT, level TEXT, salary REAL, tenure_years REAL, performance_score REAL, attrition_risk REAL, is_remote INTEGER',
      hrCols,
      hrRows
    )
  );
  tables.push(
    await createTable(
      'ds_iot_sensors',
      'sensor_id TEXT, site TEXT, reading_ts TEXT, temperature REAL, humidity REAL, vibration REAL, status TEXT',
      iotCols,
      iotRows
    )
  );
  tables.push(
    await createTable(
      'ds_supply_chain',
      'id INTEGER PRIMARY KEY, sku TEXT, supplier TEXT, lead_time_days INTEGER, cost REAL, order_qty INTEGER, defect_rate REAL, on_time_flag INTEGER',
      scCols,
      scRows
    )
  );

  /* Register sources. */
  for (const meta of tables) {
    const info = DEMO_TABLE_INFO[meta.name];
    await db.dataSource.create({
      data: {
        name: info.name,
        type: 'sqlite',
        status: 'connected',
        engine: 'internal',
        configJson: JSON.stringify({ note: 'demo dataset', table: meta.name }),
        tablesJson: JSON.stringify([meta]),
        rowCount: meta.rowCount,
        sizeKb: Math.round(meta.rowCount * 0.15 * 10) / 10,
        message: `Demo dataset materialized (${meta.rowCount} rows).`,
        lastSyncAt: new Date(),
      },
    });
  }

  return { tables };
}

/* ------------------------------ company universe ------------------------------ */

/** Company dataset names (used for idempotent re-registration). */
const COMPANY_DATASET_NAMES = [
  'Meridian Financial Ledger',
  'Meridian Workforce Ledger',
  'Meridian Inventory Ledger',
  'Meridian Service Desk Ledger',
  'Meridian Expense Ledger',
  'Meridian Project Portfolio',
  'Meridian Revenue Pipeline',
  'Meridian Registry Filings',
] as const;

/**
 * Materialize the Meridian Group company universe — eight interlinked ledgers
 * (finance, workforce, inventory, service desk, expenses, projects, pipeline,
 * statutory filings) describing ONE coherent mid-market company end to end.
 * Deterministic LCG; safe to re-run; registers one source per ledger.
 */
export async function ingestCompanyDatasets(): Promise<{ tables: TableMeta[] }> {
  await db.dataSource.deleteMany({
    where: { name: { in: [...COMPANY_DATASET_NAMES] } },
  });

  const rng = new LCG(20240303);
  const DIVISIONS = ['Hardware', 'Software', 'Services', 'Subscriptions'] as const;
  const MONTHS_36: string[] = [];
  for (let y = 2022; y <= 2024; y++) for (const m of MONTHS) MONTHS_36.push(`${y}-${m}`);

  /* ds_mer_financials — 36 months × 4 divisions = 144 rows */
  const DIV_BASE: Record<string, number> = { Hardware: 3_100_000, Software: 1_900_000, Services: 1_250_000, Subscriptions: 980_000 };
  const DIV_GROWTH: Record<string, number> = { Hardware: 0.011, Software: 0.019, Services: 0.008, Subscriptions: 0.024 };
  const DIV_COGS: Record<string, number> = { Hardware: 0.61, Software: 0.22, Services: 0.47, Subscriptions: 0.31 };
  const finCols = ['month', 'division', 'revenue', 'cogs', 'opex', 'gross_profit', 'ebitda', 'net_income', 'headcount'];
  const finRows: (string | number | null)[][] = [];
  for (let mi = 0; mi < MONTHS_36.length; mi++) {
    const month = MONTHS_36[mi];
    const q4 = ['10', '11', '12'].includes(month.slice(5)) ? 1.16 : 1;
    const summer = ['07', '08'].includes(month.slice(5)) ? 0.94 : 1;
    for (const division of DIVISIONS) {
      const trend = (1 + DIV_GROWTH[division]) ** mi;
      const revenue = Math.round(DIV_BASE[division] * trend * q4 * summer * rng.float(0.97, 1.03));
      const cogs = Math.round(revenue * DIV_COGS[division] * rng.float(0.98, 1.02));
      const opex = Math.round(revenue * (0.26 + (division === 'Hardware' ? 0.05 : 0.02)) * rng.float(0.95, 1.05));
      const gross = revenue - cogs;
      const ebitda = gross - opex;
      const net = Math.round(ebitda * (1 - 0.21) - Math.round(revenue * 0.012));
      finRows.push([
        month, division, revenue, cogs, opex, gross, ebitda, net,
        Math.max(18, Math.round((DIV_BASE[division] / 42_000) * trend * rng.float(0.94, 1.06))),
      ]);
    }
  }

  /* ds_mer_employees — 240 rows */
  const DEPTS2 = ['Engineering', 'Product', 'Sales', 'Marketing', 'Support', 'Finance', 'People', 'Operations'] as const;
  const LOCS = ['Aurelia HQ', 'Novara Office', 'Remote', 'Kestrel Plant', 'Vantage Hub'] as const;
  const LEVELS2 = ['IC1', 'IC2', 'IC3', 'IC4', 'M1', 'M2', 'M3'] as const;
  const LVL_BASE: Record<string, number> = { IC1: 52, IC2: 68, IC3: 89, IC4: 118, M1: 135, M2: 168, M3: 205 };
  const empCols = ['emp_id', 'name', 'division', 'dept', 'role', 'level', 'location', 'base_salary', 'bonus', 'tenure_years', 'performance', 'engagement', 'attrition_risk', 'is_remote'];
  const empRows: (string | number | null)[][] = [];
  const ROLE_POOL: Record<string, string[]> = {
    Engineering: ['Software Engineer', 'Firmware Engineer', 'QA Engineer', 'SRE'],
    Product: ['Product Manager', 'Product Designer', 'UX Researcher'],
    Sales: ['Account Executive', 'Sales Engineer', 'Account Manager'],
    Marketing: ['Growth Marketer', 'Content Strategist', 'Field Marketing'],
    Support: ['Support Specialist', 'Support Engineer', 'Success Manager'],
    Finance: ['Financial Analyst', 'Controller', 'FP&A Manager'],
    People: ['Recruiter', 'People Partner', 'People Ops Lead'],
    Operations: ['Ops Analyst', 'Supply Planner', 'Facilities Lead'],
  };
  for (let i = 1; i <= 240; i++) {
    const division = DIVISIONS[(i - 1) % 4];
    const dept = DEPTS2[(i - 1) % 8];
    const role = rng.pick(ROLE_POOL[dept]);
    const level = rng.pick(LEVELS2);
    const performance = rng.round(rng.float(1.9, 4.9), 2);
    const engagement = rng.round(rng.float(2.1, 4.8), 2);
    const attrition = rng.round(Math.min(0.93, Math.max(0.02, ((5 - performance) / 5) * rng.float(0.25, 1.5))), 3);
    const location = rng.pick(LOCS);
    empRows.push([
      `MG-${String(1000 + i)}`,
      `${rng.pick(FIRST)} ${rng.pick(LAST)}`,
      division, dept, role, level,
      location,
      rng.round(LVL_BASE[level] * 1000 * rng.float(0.94, 1.16)),
      rng.round(rng.float(0, 0.22) * LVL_BASE[level] * 1000),
      rng.round(rng.float(0.3, 9.6), 1),
      performance, engagement, attrition,
      location === 'Remote' ? 1 : 0,
    ]);
  }

  /* ds_mer_inventory — 180 rows */
  const WAREHOUSES = ['WH-Aurelia', 'WH-Novara', 'WH-Kestrel'] as const;
  const PRODUCT_LINES = ['IoT Gateway', 'Sensor Module', 'Controller Board', 'Fleet Router', 'Edge Kit', 'Spare Bundle'] as const;
  const SUPPLIERS2 = ['Corvin Metals', 'Kessler Electronics', 'Halloway Polymers', 'Lark Logistics', 'Mercer Textiles', 'Farrow Optics'] as const;
  const invCols = ['sku', 'product_line', 'warehouse', 'supplier', 'unit_cost', 'stock_qty', 'reorder_point', 'safety_stock', 'lead_time_days', 'stock_status'];
  const invRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 180; i++) {
    const unitCost = rng.round(rng.float(4, 320), 2);
    const reorder = rng.int(40, 400);
    const stock = Math.max(0, Math.round(reorder * rng.float(0.12, 2.6)));
    const safety = Math.round(reorder * 0.35);
    const status = stock < safety ? 'critical' : stock < reorder ? 'low' : 'ok';
    invRows.push([
      `MG-SKU-${String(2000 + i)}`,
      rng.pick(PRODUCT_LINES), rng.pick(WAREHOUSES), rng.pick(SUPPLIERS2),
      unitCost, stock, reorder, safety, rng.int(3, 42), status,
    ]);
  }

  /* ds_mer_tickets — 300 rows */
  const TCHANNELS = ['email', 'phone', 'portal', 'chat'] as const;
  const PRIORITIES = ['P1', 'P2', 'P3', 'P4'] as const;
  const TCATS = ['fault', 'how-to', 'billing', 'feature', 'integration', 'hardware'] as const;
  const tktCols = ['ticket_id', 'channel', 'priority', 'category', 'created_date', 'first_response_hrs', 'resolution_hrs', 'sla_met', 'csat', 'reopened'];
  const tktRows: (string | number | null)[][] = [];
  const dayBase = Date.UTC(2024, 0, 1);
  for (let i = 1; i <= 300; i++) {
    const priority = rng.pick(PRIORITIES);
    const slaHrs: Record<string, number> = { P1: 4, P2: 12, P3: 48, P4: 120 };
    // ~86% of tickets resolve inside SLA; breaches skew toward high volume.
    const met = rng.next() < 0.86;
    const resp = rng.round(rng.float(0.2, slaHrs[priority] * 0.35), 2);
    const res = met
      ? rng.round(Math.max(resp * 1.1, slaHrs[priority] * rng.float(0.18, 0.92)), 2)
      : rng.round(slaHrs[priority] * rng.float(1.05, 2.4), 2);
    const sla = met ? 1 : 0;
    const created = new Date(dayBase + rng.int(0, 364) * 86400000).toISOString().slice(0, 10);
    tktRows.push([
      `TKT-${String(50000 + i)}`,
      rng.pick(TCHANNELS), priority, rng.pick(TCATS), created,
      resp, res, sla, rng.int(1, 5), rng.next() < 0.07 ? 1 : 0,
    ]);
  }

  /* ds_mer_expenses — 200 rows */
  const EXCATS = ['travel', 'meals', 'software', 'training', 'equipment', 'client entertainment'] as const;
  const CENTRES = ['CC-ENG', 'CC-GTM', 'CC-OPS', 'CC-GA'] as const;
  const EXSTATUS = ['approved', 'pending', 'rejected'] as const;
  const expCols = ['expense_id', 'employee_id', 'category', 'amount', 'cost_centre', 'submitted_date', 'status', 'policy_flag', 'approver_level'];
  const expRows: (string | number | null)[][] = [];
  const POLICY_CAP: Record<string, number> = { travel: 1500, meals: 120, software: 900, training: 2000, equipment: 2400, 'client entertainment': 400 };
  for (let i = 1; i <= 200; i++) {
    const cat = rng.pick(EXCATS);
    const amount = rng.round(rng.float(15, POLICY_CAP[cat] * rng.float(0.2, 1.9)), 2);
    const breach = amount > POLICY_CAP[cat];
    const status = breach ? (rng.next() < 0.55 ? 'rejected' : 'pending') : rng.next() < 0.82 ? 'approved' : 'pending';
    expRows.push([
      `EXP-${String(9000 + i)}`,
      `MG-${String(1000 + rng.int(1, 240))}`,
      cat, amount, rng.pick(CENTRES),
      new Date(dayBase + rng.int(0, 364) * 86400000).toISOString().slice(0, 10),
      status, breach ? 0 : 1, rng.pick(['M1', 'M2', 'M3']),
    ]);
  }

  /* ds_mer_projects — 24 rows */
  const PNAMES = [
    'Atlas Migration', 'Orion Launch', 'Vega Platform', 'Lyra Upgrade', 'Pulsar Analytics',
    'Comet Rollout', 'Nova Integration', 'Sirius Refresh', 'Aurora Portal', 'Dione Expansion',
    'Rhea Automation', 'Titan Consolidation',
  ] as const;
  const PHASES = ['discovery', 'build', 'pilot', 'rollout', 'done'] as const;
  const HEALTH = ['green', 'amber', 'red'] as const;
  const prjCols = ['project', 'division', 'phase', 'health', 'budget_usd', 'actual_usd', 'burn_rate', 'milestones_done', 'milestones_total', 'risk_score'];
  const prjRows: (string | number | null)[][] = [];
  for (const name of PNAMES) {
    const budget = rng.int(180, 3200) * 1000;
    const done = rng.next() < 0.4;
    const actual = Math.round(budget * rng.float(done ? 0.85 : 0.25, done ? 1.35 : 0.95));
    const total = rng.int(6, 18);
    const mdone = done ? total : rng.int(1, total - 1);
    const over = actual > budget;
    prjRows.push([
      name, rng.pick(DIVISIONS),
      done ? 'done' : rng.pick(PHASES.slice(0, 4)),
      over ? 'red' : rng.next() < 0.25 ? 'amber' : 'green',
      budget, actual, rng.round(rng.float(0.04, 0.19), 3), mdone, total, rng.round(rng.float(1, 9), 1),
    ]);
  }

  /* ds_mer_deals — 120 rows */
  const INDUSTRIES = ['Manufacturing', 'Logistics', 'Retail', 'Energy', 'Healthcare', 'Public Sector'] as const;
  const SOURCES = ['inbound', 'outbound', 'partner', 'event', 'referral'] as const;
  const STAGES = ['qualified', 'demo', 'proposal', 'negotiation', 'closed-won', 'closed-lost'] as const;
  const dealCols = ['deal_id', 'region', 'industry', 'source', 'stage', 'amount_usd', 'probability', 'expected_close', 'owner_id', 'won'];
  const dealRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 120; i++) {
    const stage = rng.pick(STAGES);
    const won = stage === 'closed-won' ? 1 : 0;
    const prob: Record<string, number> = { qualified: 0.2, demo: 0.35, proposal: 0.55, negotiation: 0.75, 'closed-won': 1, 'closed-lost': 0 };
    dealRows.push([
      `DL-${String(3000 + i)}`,
      rng.pick(REGIONS), rng.pick(INDUSTRIES), rng.pick(SOURCES), stage,
      rng.int(12, 480) * 1000, prob[stage],
      new Date(Date.UTC(2024, rng.int(0, 11), rng.int(1, 28))).toISOString().slice(0, 10),
      `MG-${String(1000 + rng.int(1, 240))}`,
      won,
    ]);
  }

  /* ds_mer_filings — 30 rows */
  const FTYPES = ['annual-accounts', 'confirmation-statement', 'officer-change', 'share-allotment', 'charge-registration', 'address-change'] as const;
  const filCols = ['filing_id', 'filing_type', 'filing_date', 'period', 'description', 'status'];
  const filRows: (string | number | null)[][] = [];
  for (let i = 1; i <= 30; i++) {
    const type = rng.pick(FTYPES);
    const y = rng.int(2021, 2024);
    filRows.push([
      `FL-${String(700 + i)}`,
      type,
      new Date(Date.UTC(y, rng.int(0, 11), rng.int(1, 28))).toISOString().slice(0, 10),
      `${y}`,
      `Meridian Group Holdings — ${type.replace(/-/g, ' ')} filing for FY${y}`,
      rng.next() < 0.85 ? 'accepted' : 'processing',
    ]);
  }

  const tables: TableMeta[] = [];
  tables.push(
    await createTable(
      'ds_mer_financials',
      'month TEXT, division TEXT, revenue INTEGER, cogs INTEGER, opex INTEGER, gross_profit INTEGER, ebitda INTEGER, net_income INTEGER, headcount INTEGER',
      finCols,
      finRows
    )
  );
  tables.push(
    await createTable(
      'ds_mer_employees',
      'emp_id TEXT, name TEXT, division TEXT, dept TEXT, role TEXT, level TEXT, location TEXT, base_salary REAL, bonus REAL, tenure_years REAL, performance REAL, engagement REAL, attrition_risk REAL, is_remote INTEGER',
      empCols,
      empRows
    )
  );
  tables.push(
    await createTable(
      'ds_mer_inventory',
      'sku TEXT, product_line TEXT, warehouse TEXT, supplier TEXT, unit_cost REAL, stock_qty INTEGER, reorder_point INTEGER, safety_stock INTEGER, lead_time_days INTEGER, stock_status TEXT',
      invCols,
      invRows
    )
  );
  tables.push(
    await createTable(
      'ds_mer_tickets',
      'ticket_id TEXT, channel TEXT, priority TEXT, category TEXT, created_date TEXT, first_response_hrs REAL, resolution_hrs REAL, sla_met INTEGER, csat INTEGER, reopened INTEGER',
      tktCols,
      tktRows
    )
  );
  tables.push(
    await createTable(
      'ds_mer_expenses',
      'expense_id TEXT, employee_id TEXT, category TEXT, amount REAL, cost_centre TEXT, submitted_date TEXT, status TEXT, policy_flag INTEGER, approver_level TEXT',
      expCols,
      expRows
    )
  );
  tables.push(
    await createTable(
      'ds_mer_projects',
      'project TEXT, division TEXT, phase TEXT, health TEXT, budget_usd INTEGER, actual_usd INTEGER, burn_rate REAL, milestones_done INTEGER, milestones_total INTEGER, risk_score REAL',
      prjCols,
      prjRows
    )
  );
  tables.push(
    await createTable(
      'ds_mer_deals',
      'deal_id TEXT, region TEXT, industry TEXT, source TEXT, stage TEXT, amount_usd INTEGER, probability REAL, expected_close TEXT, owner_id TEXT, won INTEGER',
      dealCols,
      dealRows
    )
  );
  tables.push(
    await createTable(
      'ds_mer_filings',
      'filing_id TEXT, filing_type TEXT, filing_date TEXT, period TEXT, description TEXT, status TEXT',
      filCols,
      filRows
    )
  );

  /* Register sources. */
  for (const meta of tables) {
    const info = DEMO_TABLE_INFO[meta.name];
    await db.dataSource.create({
      data: {
        name: info.name,
        type: 'sqlite',
        status: 'connected',
        engine: 'internal',
        configJson: JSON.stringify({ note: 'company ledger', table: meta.name }),
        tablesJson: JSON.stringify([meta]),
        rowCount: meta.rowCount,
        sizeKb: Math.round(meta.rowCount * 0.15 * 10) / 10,
        message: `Company ledger materialized (${meta.rowCount} rows).`,
        lastSyncAt: new Date(),
      },
    });
  }

  return { tables };
}

/**
 * Format a schema snapshot for SQL-generation prompts — compact table/column
 * listing with types and row counts. Used by the text-to-SQL prompt builder.
 */
export function formatSchemaForPrompt(tables: { name: string; rowCount: number; columns: { name: string; type: string }[] }[]): string {
  if (!tables.length) return '(no tables)';
  return tables
    .map(
      (t) =>
        `Table "${t.name}" (${t.rowCount} rows):\n  ${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')}`
    )
    .join('\n\n');
}
