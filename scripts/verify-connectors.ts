/**
 * MAKOS connector suite verification - end-to-end proof for every connector
 * type: internal materialization (sqlite/csv/json/excel), external
 * registration validation, sync with bridge mirrors per engine family, and
 * regression checks on the pre-existing flows.
 *
 * Requires the dev server on :3000 (the script waits for readiness).
 * Run: bun scripts/verify-connectors.ts
 */
import * as XLSX from 'xlsx';
import { db } from '@/lib/db';
import {
  deleteSource,
  registerSource,
  syncSource,
  type ConnectorTypeLocal,
} from '@/lib/makos/mercury/connectors';

const BASE = 'http://localhost:3000';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  if (ok) {
    passed++;
    console.log(`  PASS ${name} - ${detail}`);
  } else {
    failed++;
    failures.push(`${name} - ${detail}`);
    console.log(`  FAIL ${name} - ${detail}`);
  }
}

async function call(
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

async function waitForServer(timeoutMs = 90000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/makos/data/sources`);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

async function datasets(): Promise<{ table: string; rowCount: number }[]> {
  const { data } = await call('GET', '/api/makos/data/datasets');
  return (data as unknown as { table: string; rowCount: number }[]) ?? [];
}

/* ------------------------------ external configs ------------------------------ */

const EXTERNAL_PROBES: { type: ConnectorTypeLocal; config: Record<string, string> }[] = [
  { type: 'mysql', config: { host: 'mysql.internal', port: '3306', database: 'shop', user: 'reader', password: 'pw' } },
  { type: 'mariadb', config: { host: 'mariadb.internal', port: '3306', database: 'shop', user: 'reader', password: 'pw' } },
  { type: 'oracle', config: { host: 'oracle.internal', port: '1521', serviceName: 'ORCLPDB1', user: 'READER', password: 'pw' } },
  { type: 'sqlserver', config: { host: 'mssql.internal', port: '1433', database: 'wide', user: 'reader', password: 'pw' } },
  { type: 'doris', config: { host: 'doris-fe.internal', queryPort: '9030', httpPort: '8030', database: 'ads', user: 'reader', password: 'pw' } },
  { type: 'starrocks', config: { host: 'sr-fe.internal', queryPort: '9030', database: 'ads', user: 'reader', password: 'pw' } },
  { type: 'databend', config: { url: 'https://app.databend.example.com', database: 'analytics', user: 'reader', apiKey: 'key' } },
  { type: 'duckdb', config: { path: 'warehouse.duckdb' } },
  { type: 'hive', config: { host: 'hive.internal', port: '10000', database: 'default', user: 'reader', password: 'pw' } },
  { type: 'spark', config: { host: 'spark-thrift.internal', port: '10000', database: 'default', user: 'reader', password: 'pw' } },
  { type: 'trino', config: { host: 'trino.internal', port: '8080', database: 'hive.default', user: 'reader', password: 'pw' } },
  { type: 'snowflake', config: { account: 'xy12345', host: 'xy12345.snowflakecomputing.com', database: 'analytics', user: 'reader', password: 'pw' } },
  { type: 'bigquery', config: { projectId: 'makos-analytics', database: 'analytics', serviceAccount: 'makos@makos-analytics.iam.gserviceaccount.com', privateKey: 'pk' } },
  { type: 'elasticsearch', config: { host: 'elastic.internal', port: '9200', index: 'logs-*', apiKey: 'key' } },
  { type: 'mongodb', config: { uri: 'mongodb://mongo.internal:27017', database: 'app', user: 'reader', password: 'pw' } },
];

const FAMILY_EXPECT: Record<string, { tables: number; rows: number; label: string }> = {
  relational: { tables: 3, rows: 240, label: 'customers+sales+products' },
  olap: { tables: 2, rows: 505, label: 'olap_events+funnel' },
  bigdata: { tables: 1, rows: 80, label: 'batch_jobs' },
  warehouse: { tables: 1, rows: 90, label: 'warehouse_funnel' },
  document: { tables: 1, rows: 60, label: 'documents_metrics' },
};

const TYPE_FAMILY: Record<string, string> = {
  mysql: 'relational', mariadb: 'relational', oracle: 'relational', sqlserver: 'relational',
  doris: 'olap', starrocks: 'olap', databend: 'olap', duckdb: 'olap',
  hive: 'bigdata', spark: 'bigdata', trino: 'bigdata',
  snowflake: 'warehouse', bigquery: 'warehouse',
  elasticsearch: 'document', mongodb: 'document',
};

/* ------------------------------ main ------------------------------ */

async function main() {
  console.log('MAKOS connector suite verification - start');
  const up = await waitForServer();
  if (!up) {
    console.error('dev server on :3000 never became ready - aborting');
    process.exit(1);
  }
  console.log('dev server ready');

  /* 1) Excel end-to-end (HTTP). */
  console.log('\n[1] Excel end-to-end');
  const wb = XLSX.utils.book_new();
  const aoa1: (string | number | boolean | Date)[][] = [
    ['product', 'units', 'price', 'recorded_at', 'active'],
    ['Aurelia Core', 12, 89.5, new Date(Date.UTC(2024, 10, 4, 9, 30)), true],
    ['Novara Pro', 7, 129.99, new Date(Date.UTC(2024, 10, 5, 10, 0)), false],
    ['Kestrel Lite', 25, 39.25, new Date(Date.UTC(2024, 10, 6, 11, 15)), true],
    ['Vantage Max', 3, 249, new Date(Date.UTC(2024, 10, 7, 14, 45)), true],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa1, { cellDates: true }), 'Sheet1');
  const aoa2: (string | number)[][] = [
    ['region', 'revenue'],
    ['North', 1200.5],
    ['South', 890.25],
    ['East', 2450],
    ['West', 640.75],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa2), 'Region Rollup');
  const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx', cellDates: true }) as string;
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${b64}`;

  const excelRes = await call('POST', '/api/makos/data/sources/excel', {
    name: 'Excel Probe',
    fileBase64: dataUrl,
  });
  check(
    'excel register (201, connected, 2 sheets)',
    excelRes.status === 201 &&
      excelRes.data.status === 'connected' &&
      excelRes.data.engine === 'internal' &&
      Array.isArray(excelRes.data.tables) &&
      (excelRes.data.tables as unknown[]).length === 2,
    `status=${excelRes.status} message=${String(excelRes.data.message ?? '')}`
  );

  let dsList = await datasets();
  const s1 = dsList.find((d) => d.table === 'ds_excel_probe_sheet1');
  const s2 = dsList.find((d) => d.table === 'ds_excel_probe_region_rollup');
  check(
    'excel tables in dataset registry',
    !!s1 && !!s2 && s1.rowCount === 4 && s2.rowCount === 4,
    `ds_excel_probe_sheet1=${s1?.rowCount ?? 'missing'} ds_excel_probe_region_rollup=${s2?.rowCount ?? 'missing'}`
  );

  const excelQuery = await call('POST', '/api/makos/data/query', {
    sql: 'SELECT product, units, price, recorded_at, active FROM ds_excel_probe_sheet1 ORDER BY units DESC',
  });
  const excelRows = (excelQuery.data.rows as Record<string, string | number | null>[]) ?? [];
  check(
    'excel query + typing (INTEGER/REAL/date ISO)',
    excelQuery.status === 200 &&
      excelRows.length === 4 &&
      excelRows[0]?.units === 25 &&
      excelRows[0]?.price === 39.25 &&
      typeof excelRows[3]?.recorded_at === 'string' &&
      String(excelRows[3]?.recorded_at).startsWith('2024-11-'),
    `rows=${excelRows.length} top=${JSON.stringify(excelRows[0] ?? {})}`
  );

  const excelAgg = await call('POST', '/api/makos/data/query', {
    sql: 'SELECT region, ROUND(SUM(revenue), 2) AS total FROM ds_excel_probe_region_rollup GROUP BY region ORDER BY total DESC',
  });
  check(
    'excel second-sheet aggregation',
    excelAgg.status === 200 &&
      (excelAgg.data.rows as Record<string, number | string>[])?.[0]?.region === 'East',
    `rows=${JSON.stringify(excelAgg.data.rows ?? [])}`
  );

  /* 2) Sync of the registered postgres source (HTTP) → relational bridge mirror. */
  console.log('\n[2] Postgres source sync → relational bridge mirror');
  const sourcesRes = await call('GET', '/api/makos/data/sources');
  const sources = (sourcesRes.data as unknown as { id: string; name: string; type: string }[]) ?? [];
  const pg = sources.find((s) => s.name === 'Analytics Cluster (registered)');
  check('postgres seed source present', !!pg, `sources=${sources.length}`);

  if (pg) {
    const sync1 = await call('POST', '/api/makos/data/sources/sync', { id: pg.id });
    const t1 = (sync1.data.tables as { name: string; rowCount: number }[]) ?? [];
    check(
      'postgres sync → synced bridge (3 tables, 240 rows)',
      sync1.status === 200 &&
        sync1.data.ok === true &&
        sync1.data.status === 'synced' &&
        t1.length === 3 &&
        sync1.data.rowCount === 240,
      `status=${sync1.status} result=${String(sync1.data.status ?? '')} tables=${t1.map((t) => `${t.name}:${t.rowCount}`).join(',')}`
    );
    const cust = t1.find((t) => t.name.startsWith('ds_customers_'));
    if (cust) {
      const q = await call('POST', '/api/makos/data/query', {
        sql: `SELECT segment, COUNT(*) AS n, ROUND(AVG(lifetime_value), 0) AS avg_ltv FROM ${cust.name} GROUP BY segment ORDER BY n DESC`,
      });
      check(
        'mirror table queryable',
        q.status === 200 && (q.data.rows as unknown[])?.length === 3,
        `rows=${JSON.stringify(q.data.rows ?? [])}`
      );
    } else {
      check('mirror table queryable', false, 'ds_customers mirror table missing');
    }

    const sync2 = await call('POST', `/api/makos/data/sources/sync?id=${pg.id}`);
    const t2 = (sync2.data.tables as { name: string }[]) ?? [];
    check(
      'second sync replaces mirror (idempotent)',
      sync2.status === 200 &&
        sync2.data.status === 'synced' &&
        t2.length === 3 &&
        t1.every((t, i) => t.name === t2[i]?.name),
      `tables=${t2.map((t) => t.name).join(',')}`
    );

    const after = (await call('GET', '/api/makos/data/sources')).data as unknown as {
      name: string;
      status: string;
      engine: string;
      message?: string;
    }[];
    const pgAfter = after.find((s) => s.name === 'Analytics Cluster (registered)');
    check(
      'source row now synced/bridge with honest message',
      pgAfter?.status === 'synced' && pgAfter?.engine === 'bridge',
      `status=${pgAfter?.status} engine=${pgAfter?.engine} msg=${String(pgAfter?.message ?? '').slice(0, 120)}`
    );
  }

  /* 3) New external registration (clickhouse) + olap mirror (HTTP). */
  console.log('\n[3] ClickHouse registration + sync → olap bridge mirror');
  const chReg = await call('POST', '/api/makos/data/sources', {
    name: 'CH Probe',
    type: 'clickhouse',
    config: { host: 'ch.internal', port: '8123', database: 'events', user: 'default', password: 'tok_9f' },
  });
  check(
    'clickhouse register (201, registered)',
    chReg.status === 201 && chReg.data.status === 'registered' && chReg.data.engine === 'external',
    `status=${chReg.status} msg=${String(chReg.data.message ?? '')}`
  );
  const chId = chReg.data.id as string | undefined;
  if (chId) {
    const chSync = await call('POST', '/api/makos/data/sources/sync', { id: chId });
    const chTables = (chSync.data.tables as { name: string; rowCount: number }[]) ?? [];
    check(
      'clickhouse sync → synced olap mirror (2 tables, 505 rows)',
      chSync.status === 200 &&
        chSync.data.status === 'synced' &&
        chTables.length === 2 &&
        chSync.data.rowCount === 505,
      `tables=${chTables.map((t) => `${t.name}:${t.rowCount}`).join(',')}`
    );
    const ev = chTables.find((t) => t.name.startsWith('ds_olap_events_'));
    if (ev) {
      const q = await call('POST', '/api/makos/data/query', {
        sql: `SELECT event_type, COUNT(*) AS n, ROUND(SUM(revenue_impact), 2) AS rev FROM ${ev.name} GROUP BY event_type ORDER BY n DESC`,
      });
      check(
        'olap mirror queryable',
        q.status === 200 && (q.data.rows as unknown[])?.length === 7,
        `rows=${(q.data.rows as unknown[])?.length ?? 0}`
      );
    } else {
      check('olap mirror queryable', false, 'ds_olap_events mirror missing');
    }
  }

  /* 4) Validation + error paths. */
  console.log('\n[4] Validation and error paths');
  const badPort = await call('POST', '/api/makos/data/sources', {
    name: 'Bad Port',
    type: 'mysql',
    config: { host: 'mysql.internal', port: '99999', database: 'shop', user: 'reader', password: 'pw' },
  });
  check('port range validation (400)', badPort.status === 400, `status=${badPort.status} err=${String(badPort.data.error ?? '')}`);

  const missingHost = await call('POST', '/api/makos/data/sources', {
    name: 'No Host',
    type: 'mysql',
    config: { port: '3306', database: 'shop', user: 'reader', password: 'pw' },
  });
  check('required-field validation (400)', missingHost.status === 400, `status=${missingHost.status} err=${String(missingHost.data.error ?? '')}`);

  const badMongo = await call('POST', '/api/makos/data/sources', {
    name: 'Bad URI',
    type: 'mongodb',
    config: { uri: 'http://not-mongo', database: 'app', user: 'reader', password: 'pw' },
  });
  check('mongodb URI scheme validation (400)', badMongo.status === 400, `status=${badMongo.status} err=${String(badMongo.data.error ?? '')}`);

  const noExcel = await call('POST', '/api/makos/data/sources/excel', { name: 'Empty' });
  check('excel route requires fileBase64 (400)', noExcel.status === 400, `status=${noExcel.status}`);

  const sync404 = await call('POST', '/api/makos/data/sources/sync', { id: 'does-not-exist' });
  check('sync unknown id (404)', sync404.status === 404, `status=${sync404.status}`);

  /* 5) Regression: demo datasets + CSV upload path. */
  console.log('\n[5] Regression checks');
  const sales = await call('POST', '/api/makos/data/query', {
    sql: 'SELECT region, ROUND(SUM(revenue), 2) AS revenue FROM ds_sales GROUP BY region ORDER BY revenue DESC',
  });
  check(
    'ds_sales aggregation still works',
    sales.status === 200 && (sales.data.rows as unknown[])?.length === 4,
    `rows=${JSON.stringify(sales.data.rows ?? [])}`
  );

  const csvReg = await call('POST', '/api/makos/data/sources', {
    name: 'CSV Regression',
    type: 'csv',
    config: { csvData: 'region,revenue\nNorth,100.5\nSouth,200.25\nEast,50' },
  });
  const csvTable = (csvReg.data.tables as { name: string }[] | undefined)?.[0]?.name;
  const csvQuery = csvTable
    ? await call('POST', '/api/makos/data/query', { sql: `SELECT COUNT(*) AS n FROM ${csvTable}` })
    : { status: 0, data: {} };
  check(
    'CSV upload path still works',
    csvReg.status === 201 && csvQuery.status === 200,
    `table=${csvTable ?? 'missing'} query=${csvQuery.status}`
  );

  /* 6) Full lib-level sweep: every external type → bridge mirror → cleaned up. */
  console.log('\n[6] Lib-level sweep - every external connector type');
  for (const probe of EXTERNAL_PROBES) {
    const label = String(probe.type);
    try {
      const src = await registerSource(`Verify ${label}`, probe.type, probe.config);
      const res = await syncSource(src.id);
      const family = TYPE_FAMILY[label] ?? 'relational';
      const exp = FAMILY_EXPECT[family];
      const counted = await db.$queryRawUnsafe(
        `SELECT COUNT(*) AS c FROM ${res.tables?.[0]?.name ?? 'ds_none'}`
      ) as { c: number | bigint }[];
      const firstTableRows = Number(counted[0]?.c ?? 0);
      const okSync =
        res.ok === true &&
        res.status === 'synced' &&
        (res.tables?.length ?? 0) === exp.tables &&
        (res.rowCount ?? 0) === exp.rows &&
        firstTableRows === (res.tables?.[0]?.rowCount ?? -1);
      check(
        `${label} → ${family} mirror`,
        okSync,
        `tables=${res.tables?.map((t) => `${t.name}:${t.rowCount}`).join(',')} msg=${res.message.slice(0, 90)}...`
      );
      await deleteSource(src.id);
    } catch (err) {
      check(`${label} → mirror`, false, `threw: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /* 7) Cleanup probes + final state. */
  console.log('\n[7] Cleanup and final state');
  if (chId) {
    const del = await call('DELETE', `/api/makos/data/sources?id=${chId}`);
    check('CH Probe deleted', del.status === 200, `status=${del.status}`);
  }
  const excelId = excelRes.data.id as string | undefined;
  if (excelId) {
    const del = await call('DELETE', `/api/makos/data/sources?id=${excelId}`);
    check('Excel Probe deleted', del.status === 200, `status=${del.status}`);
  }
  const csvId = csvReg.data.id as string | undefined;
  if (csvId) {
    const del = await call('DELETE', `/api/makos/data/sources?id=${csvId}`);
    check('CSV Regression deleted', del.status === 200, `status=${del.status}`);
  }

  dsList = await datasets();
  const finalSources = ((await call('GET', '/api/makos/data/sources')).data as unknown as {
    name: string;
    status: string;
    engine: string;
  }[]) ?? [];
  const mirrorTables = dsList.filter((d) => d.table.includes('analytics_cluster'));
  // The registry is shared with parallel agents/other sessions - assert OUR
  // sources are all present and healthy rather than an exact global count.
  const expectedNames = [
    'Sales Orders', 'Customers', 'Products', 'Web Traffic', 'Marketing Spend',
    'HR Employees', 'IoT Sensor Readings', 'Supply Chain Orders',
    'Analytics Cluster (registered)',
  ];
  const present = expectedNames.filter((n) => finalSources.some((s) => s.name === n));
  const pgFinal = finalSources.find((s) => s.name === 'Analytics Cluster (registered)');
  check(
    'final state: 8 demo datasets + 3 postgres mirror tables, all owned sources healthy',
    dsList.length === 11 &&
      mirrorTables.length === 3 &&
      present.length === expectedNames.length &&
      pgFinal?.status === 'synced' &&
      pgFinal?.engine === 'bridge',
    `datasets=${dsList.length} (${dsList.map((d) => `${d.table}:${d.rowCount}`).join(', ')}) ownedSources=${present.length}/${expectedNames.length} registryTotal=${finalSources.length}`
  );

  const syncLogs = await db.syncLog.count();
  check('sync logs persisted', syncLogs >= 2, `syncLog rows=${syncLogs}`);

  console.log('\n--- verification summary ---');
  console.log(`passed: ${passed}  failed: ${failed}`);
  for (const f of failures) console.log(`  FAILED: ${f}`);
  console.log('MAKOS connector suite verification - done');
  process.exit(failed === 0 ? 0 : 1);
}

main()
  .then(() => db.$disconnect())
  .catch(async (err) => {
    console.error('verification crashed:', err);
    await db.$disconnect();
    process.exit(1);
  });
