#!/usr/bin/env bash
# MAKOS dev helper — launch real database servers for provider E2E tests.
# Downloads .debs (no root needed), extracts to /tmp/dbsrv/root and starts:
#   PostgreSQL 17  → 127.0.0.1:5433  (db: business, user: postgres, trust)
#   MariaDB 11.8   → 127.0.0.1:3307  (user: root, no password)
#   Redis 8        → 127.0.0.1:6391
# Seeds deterministic business data. Idempotent: skips running servers.
set -u
ROOT=/tmp/dbsrv
DEBS=$ROOT/debs
EXT=$ROOT/root
export LD_LIBRARY_PATH=$EXT/usr/lib/x86_64-linux-gnu

mkdir -p "$DEBS" "$EXT"
cd "$DEBS"
need() { [ -f "$1" ] && return 0; apt-get download "$1" >/dev/null 2>&1; }
need redis-server; need redis-tools; need liblzf1
need postgresql-17; need postgresql-client-17; need libpq5
need mariadb-server; need mariadb-server-core; need mariadb-client-core; need mariadb-common
need liburing2; need libaio1t64

for f in "$DEBS"/*.deb; do dpkg-deb -x "$f" "$EXT/" 2>/dev/null; done

# ── Redis ──
if ! ss -tln 2>/dev/null | grep -q ':6391 '; then
  mkdir -p "$ROOT/redis-data"
  "$EXT/usr/bin/redis-server" --port 6391 --daemonize yes --dir "$ROOT/redis-data" \
    --save '' --appendonly no --logfile "$ROOT/redis.log" --bind 127.0.0.1 --protected-mode yes
  echo "redis: started on :6391"
else
  echo "redis: already running"
fi

# ── PostgreSQL 17 ──
PG_BIN=$EXT/usr/lib/postgresql/17/bin
if ! ss -tln 2>/dev/null | grep -q ':5433 '; then
  mkdir -p "$ROOT/pgdata" "$ROOT/pgsock"
  [ -f "$ROOT/pgdata/PG_VERSION" ] || "$PG_BIN/initdb" -D "$ROOT/pgdata" -U postgres --auth=trust -E UTF8 >/dev/null
  "$PG_BIN/pg_ctl" -D "$ROOT/pgdata" -o "-p 5433 -c listen_addresses=127.0.0.1 -c unix_socket_directories=$ROOT/pgsock" -l "$ROOT/pg.log" start >/dev/null
  echo "postgres: started on :5433"
else
  echo "postgres: already running"
fi
"$PG_BIN/psql" -h 127.0.0.1 -p 5433 -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='business'" | grep -q 1 || \
  "$PG_BIN/psql" -h 127.0.0.1 -p 5433 -U postgres -c "CREATE DATABASE business" >/dev/null
"$PG_BIN/psql" -h 127.0.0.1 -p 5433 -U postgres -d business >/dev/null 2>&1 <<'SQL'
CREATE TABLE IF NOT EXISTS vendors (id SERIAL PRIMARY KEY, name TEXT, rating NUMERIC(3,1), region TEXT);
INSERT INTO vendors (name, rating, region)
SELECT * FROM (VALUES ('Vendor A', 4.6, 'EU'), ('Vendor B', 4.1, 'US'), ('Vendor C', 4.8, 'APAC')) AS v(name, rating, region)
WHERE NOT EXISTS (SELECT 1 FROM vendors);
SQL

# ── MariaDB ──
if ! ss -tln 2>/dev/null | grep -q ':3307 '; then
  mkdir -p "$ROOT/mariadb" "$ROOT/mariadb-sock"
  [ -d "$ROOT/mariadb/mysql" ] || "$EXT/usr/bin/mariadb-install-db" --basedir="$EXT/usr" --datadir="$ROOT/mariadb" --auth-root-authentication-method=normal --skip-test-db --user="$USER" >/dev/null 2>&1
  setsid nohup "$EXT/usr/sbin/mariadbd" --basedir="$EXT/usr" --datadir="$ROOT/mariadb" \
    --port=3307 --bind-address=127.0.0.1 --socket="$ROOT/mariadb-sock/mysqld.sock" \
    --pid-file="$ROOT/mariadb.pid" --log-error="$ROOT/mariadb.log" --user="$USER" </dev/null >/dev/null 2>&1 &
  sleep 4
  echo "mariadb: started on :3307"
else
  echo "mariadb: already running"
fi

node - <<'NODE'
(async () => {
  try {
    const mysql = require('/home/z/my-project/node_modules/mysql2/promise');
    const conn = await mysql.createConnection({ host: '127.0.0.1', port: 3307, user: 'root', password: '' });
    await conn.query('CREATE DATABASE IF NOT EXISTS crm');
    await conn.query('USE crm');
    await conn.query(`CREATE TABLE IF NOT EXISTS leads (id INT AUTO_INCREMENT PRIMARY KEY, company VARCHAR(120), stage VARCHAR(40), value_eur INT, owner VARCHAR(80))`);
    const [rows] = await conn.query('SELECT COUNT(*) AS n FROM leads');
    if (rows[0].n === 0) {
      await conn.query(`INSERT INTO leads (company, stage, value_eur, owner) VALUES ('Acme Corp','qualified',48000,'Dana'), ('Globex','proposal',92000,'Rami'), ('Initech','negotiation',61000,'Lena')`);
    }
    await conn.end();
    const Redis = require('/home/z/my-project/node_modules/ioredis');
    const r = new Redis({ host: '127.0.0.1', port: 6391 });
    await r.set('makos:feature:gpu-procurement', 'approved');
    await r.hset('makos:vendor:ratings', 'Vendor A', '4.6', 'Vendor B', '4.1');
    await r.lpush('makos:queue:orders', 'PO-2026-001', 'PO-2026-002');
    r.disconnect();
    console.log('seed: mariadb crm.leads + redis keys OK');
  } catch (e) {
    console.error('seed failed:', e.message);
    process.exit(1);
  }
})();
NODE

echo "All provider test endpoints ready:"
echo "  postgres://postgres@127.0.0.1:5433/business"
echo "  mysql://root@127.0.0.1:3307/crm"
echo "  redis://127.0.0.1:6391"
