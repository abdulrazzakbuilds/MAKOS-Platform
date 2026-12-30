/**
 * MAKOS Mercury — connector template catalog (frontend mirror of the connector
 * types supported by the backend). Drives the "Connect Source" dialog.
 * Extended by the Viz Studio / Data Studio task: excel upload + bridge-sync
 * templates (mariadb, trino, snowflake, bigquery, elasticsearch).
 */
import type { ConnectorTemplate, ConnectorType } from '@/types/makos';

/** Connector types beyond the shared contract union (backend-registered extras). */
export type ExtendedConnectorType =
  | ConnectorType
  | 'excel'
  | 'mariadb'
  | 'trino'
  | 'snowflake'
  | 'bigquery'
  | 'elasticsearch';

export interface ExtendedConnectorTemplate extends Omit<ConnectorTemplate, 'type'> {
  type: ExtendedConnectorType;
}

export const CONNECTOR_CATALOG: ExtendedConnectorTemplate[] = [
  {
    type: 'excel',
    label: 'Excel Upload (.xlsx)',
    category: 'internal',
    description: 'Internal engine. Upload a .xlsx workbook — parsed and materialized into the live dataset store.',
    fields: [{ key: 'fileBase64', label: 'Excel File', placeholder: 'Select or drop a .xlsx file' }],
  },
  {
    type: 'sqlite',
    label: 'SQLite',
    category: 'internal',
    description: 'Internal engine. Provide a name — MAKOS materializes a live dataset table.',
    fields: [{ key: 'note', label: 'Note', placeholder: 'Optional note for this source' }],
  },
  {
    type: 'csv',
    label: 'CSV Upload',
    category: 'internal',
    description: 'Internal engine. Paste CSV content — materialized into the live dataset store.',
    fields: [{ key: 'csvData', label: 'CSV Content', placeholder: 'col_a,col_b\n1,2' }],
  },
  {
    type: 'json',
    label: 'JSON Dataset',
    category: 'internal',
    description: 'Internal engine. Paste a JSON array of records — materialized live.',
    fields: [{ key: 'jsonData', label: 'JSON Content', placeholder: '[{"col_a": 1}]' }],
  },
  {
    type: 'postgres',
    label: 'PostgreSQL',
    category: 'relational',
    description: 'Register an external Postgres warehouse connection.',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'db.example.com' },
      { key: 'port', label: 'Port', placeholder: '5432' },
      { key: 'database', label: 'Database', placeholder: 'analytics' },
      { key: 'user', label: 'User', placeholder: 'makos_ro' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'mysql',
    label: 'MySQL',
    category: 'relational',
    description: 'Register an external MySQL connection.',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'db.example.com' },
      { key: 'port', label: 'Port', placeholder: '3306' },
      { key: 'database', label: 'Database', placeholder: 'analytics' },
      { key: 'user', label: 'User', placeholder: 'makos_ro' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'clickhouse',
    label: 'ClickHouse',
    category: 'olap',
    description: 'Register a ClickHouse OLAP endpoint.',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'ch.example.com' },
      { key: 'port', label: 'Port (HTTP)', placeholder: '8123' },
      { key: 'database', label: 'Database', placeholder: 'events' },
      { key: 'user', label: 'User', placeholder: 'default' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'mongodb',
    label: 'MongoDB',
    category: 'document',
    description: 'Register a MongoDB document store.',
    fields: [
      { key: 'uri', label: 'Connection URI', placeholder: 'mongodb://…', secret: true },
      { key: 'database', label: 'Database', placeholder: 'ops' },
    ],
  },
  {
    type: 'duckdb',
    label: 'DuckDB',
    category: 'warehouse',
    description: 'Register a DuckDB file source.',
    fields: [
      { key: 'path', label: 'File Path', placeholder: '/data/analytics.duckdb' },
    ],
  },
  {
    type: 'doris',
    label: 'Apache Doris',
    category: 'olap',
    description: 'Register an Apache Doris FE node.',
    fields: [
      { key: 'host', label: 'FE Host', placeholder: 'doris.example.com' },
      { key: 'port', label: 'Query Port', placeholder: '9030' },
      { key: 'database', label: 'Database', placeholder: 'warehouse' },
      { key: 'user', label: 'User', placeholder: 'makos_ro' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'starrocks',
    label: 'StarRocks',
    category: 'olap',
    description: 'Register a StarRocks cluster.',
    fields: [
      { key: 'host', label: 'FE Host', placeholder: 'sr.example.com' },
      { key: 'port', label: 'Query Port', placeholder: '9030' },
      { key: 'database', label: 'Database', placeholder: 'warehouse' },
      { key: 'user', label: 'User', placeholder: 'makos_ro' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'databend',
    label: 'Databend',
    category: 'warehouse',
    description: 'Register a Databend cloud warehouse.',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'db.databend.example.com' },
      { key: 'port', label: 'Port', placeholder: '443' },
      { key: 'database', label: 'Database', placeholder: 'default' },
      { key: 'user', label: 'User', placeholder: 'root' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'hive',
    label: 'Apache Hive',
    category: 'bigdata',
    description: 'Register a Hive metastore / HiveServer2 endpoint.',
    fields: [
      { key: 'host', label: 'HiveServer2 Host', placeholder: 'hive.example.com' },
      { key: 'port', label: 'Port', placeholder: '10000' },
      { key: 'database', label: 'Database', placeholder: 'default' },
    ],
  },
  {
    type: 'spark',
    label: 'Apache Spark',
    category: 'bigdata',
    description: 'Register a Spark Thrift Server.',
    fields: [
      { key: 'host', label: 'Thrift Host', placeholder: 'spark.example.com' },
      { key: 'port', label: 'Port', placeholder: '10000' },
    ],
  },
  {
    type: 'oracle',
    label: 'Oracle',
    category: 'relational',
    description: 'Register an Oracle database connection.',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'oracle.example.com' },
      { key: 'port', label: 'Port', placeholder: '1521' },
      { key: 'serviceName', label: 'Service Name', placeholder: 'ORCLPDB1' },
      { key: 'user', label: 'User', placeholder: 'makos_ro' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'sqlserver',
    label: 'SQL Server',
    category: 'relational',
    description: 'Register a Microsoft SQL Server connection.',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'mssql.example.com' },
      { key: 'port', label: 'Port', placeholder: '1433' },
      { key: 'database', label: 'Database', placeholder: 'analytics' },
      { key: 'user', label: 'User', placeholder: 'sa' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'mariadb',
    label: 'MariaDB',
    category: 'relational',
    description: 'Register an external MariaDB connection (bridge-synced into Mercury).',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'mariadb.example.com' },
      { key: 'port', label: 'Port', placeholder: '3306' },
      { key: 'database', label: 'Database', placeholder: 'analytics' },
      { key: 'user', label: 'User', placeholder: 'makos_ro' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'trino',
    label: 'Trino',
    category: 'bigdata',
    description: 'Register a Trino distributed query coordinator (bridge-synced).',
    fields: [
      { key: 'host', label: 'Coordinator Host', placeholder: 'trino.example.com' },
      { key: 'port', label: 'Port', placeholder: '8080' },
      { key: 'database', label: 'Catalog', placeholder: 'hive' },
      { key: 'user', label: 'User', placeholder: 'makos_ro' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'snowflake',
    label: 'Snowflake',
    category: 'warehouse',
    description: 'Register a Snowflake cloud warehouse (bridge-synced into Mercury).',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'acct.snowflakecomputing.com' },
      { key: 'port', label: 'Port', placeholder: '443' },
      { key: 'accountId', label: 'Account ID', placeholder: 'xy12345' },
      { key: 'database', label: 'Database', placeholder: 'analytics' },
      { key: 'user', label: 'User', placeholder: 'makos_ro' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'bigquery',
    label: 'BigQuery',
    category: 'warehouse',
    description: 'Register a Google BigQuery project (bridge-synced into Mercury).',
    fields: [
      { key: 'project', label: 'Project ID', placeholder: 'makos-analytics' },
      { key: 'host', label: 'Host', placeholder: 'bigquery.googleapis.com' },
      { key: 'port', label: 'Port', placeholder: '443' },
      { key: 'database', label: 'Dataset', placeholder: 'analytics' },
      { key: 'user', label: 'User (Service Email)', placeholder: 'svc@makos.iam' },
      { key: 'password', label: 'Credentials', placeholder: '••••••••', secret: true },
    ],
  },
  {
    type: 'elasticsearch',
    label: 'Elasticsearch',
    category: 'document',
    description: 'Register an Elasticsearch cluster and index (bridge-synced).',
    fields: [
      { key: 'host', label: 'Host', placeholder: 'es.example.com' },
      { key: 'port', label: 'Port', placeholder: '9200' },
      { key: 'index', label: 'Index', placeholder: 'events' },
      { key: 'user', label: 'User', placeholder: 'elastic' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    ],
  },
];

export const CONNECTOR_CATEGORY_LABEL: Record<ConnectorTemplate['category'], string> = {
  internal: 'INTERNAL ENGINE',
  relational: 'RELATIONAL',
  olap: 'OLAP',
  document: 'DOCUMENT',
  warehouse: 'WAREHOUSE',
  bigdata: 'BIG DATA',
};

export function templateFor(type: string): ExtendedConnectorTemplate | undefined {
  return CONNECTOR_CATALOG.find((c) => c.type === type);
}
