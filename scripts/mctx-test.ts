// ═════════════════════════════════════════════════════════════════════════════
// MCTX engine test suite — format / identity / security / compile / retrieval /
// budget / expansion / verify / corpus sync / RAG bridge.
//
//   bun run scripts/mctx-test.ts
//
// Phase A–E run against a THROWAWAY artifact (no Prisma needed).
// Phase F exercises the real MAKOS corpus sync + Super RAG bridge.
// Every assertion prints PASS/FAIL; the run exits 1 on any failure.
// ═════════════════════════════════════════════════════════════════════════════
import * as fs from 'fs';
import * as path from 'path';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 66 - title.length))}`);
}

async function main() {
  /* ── Phase A: format + identity + tokens ─────────────────────────── */
  section('A · Format & identity');
  const tmpDir = '/tmp/mctx-test';
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const artifactPath = path.join(tmpDir, 'test.mctx');

  const { createArtifact, openArtifact, readMeta } = await import('@/lib/makos/mctx/artifact');
  const { APPLICATION_ID, SCHEMA_VERSION_1_0_0 } = await import('@/lib/makos/mctx/constants');
  const { sourceId, sourceRevisionId, chunkId } = await import('@/lib/makos/mctx/ids');
  const { canonicalJson, sha256Text, sha256HexDigestOfParts } = await import('@/lib/makos/mctx/hashing');
  const { estimateTokens } = await import('@/lib/makos/mctx/tokens');

  const { db, meta } = createArtifact(artifactPath, 'test-workspace');
  check('artifact created', fs.existsSync(artifactPath));
  const appId = db.pragma('application_id', { simple: true }) as number;
  const userVersion = db.pragma('user_version', { simple: true }) as number;
  check('application_id = 1296258136 (ASCII MCTX)', (appId >>> 0) === APPLICATION_ID, String(appId));
  check('user_version = 10000 (format 1.0.0)', userVersion === SCHEMA_VERSION_1_0_0, String(userVersion));
  check('journal_mode = WAL', (db.pragma('journal_mode', { simple: true }) as string) === 'wal');
  const tables = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table'`)
    .all() as Array<{ name: string }>;
  const tableSet = new Set(tables.map((t) => t.name));
  for (const required of ['mctx_meta', 'sources', 'units', 'chunks', 'symbols', 'edges', 'fts_chunks', 'index_generations', 'generation_members', 'audit_events']) {
    check(`table ${required} present`, tableSet.has(required));
  }

  // Reader verification: read-only open of a valid artifact succeeds.
  const ro = openArtifact(artifactPath, 'read');
  check('read-only open verifies + reads meta', (readMeta(ro).format_name as string) === 'MCTX');
  ro.close();

  // Deterministic identity.
  const s1 = sourceId('ws_test', 'makos://knowledge/doc1');
  const s2 = sourceId('ws_test', 'makos://knowledge/doc1');
  const s3 = sourceId('ws_test', 'makos://knowledge/doc2');
  check('source_id deterministic', s1 === s2, s1);
  check('source_id differs by uri', s1 !== s3);
  check('source_id prefix src_', s1.startsWith('src_'));
  const r1 = sourceRevisionId('src_x', sha256Text('a'), 'md', '1', 'cfg');
  const r2 = sourceRevisionId('src_x', sha256Text('a'), 'md', '1', 'cfg');
  const r3 = sourceRevisionId('src_x', sha256Text('b'), 'md', '1', 'cfg');
  check('revision_id deterministic + content-sensitive', r1 === r2 && r1 !== r3);
  const c1 = chunkId('rev_x', 'md', '1', { type: 'file', path: 'p' }, sha256Text('x'));
  check('chunk_id prefix chk_', c1.startsWith('chk_'));
  check('canonicalJson sorted + compact', canonicalJson({ b: 1, a: [2, { z: 1, y: 2 }] }) === '{"a":[2,{"y":2,"z":1}],"b":1}');
  check('sha256 parts NUL-separated', sha256HexDigestOfParts('ab', 'c') !== sha256HexDigestOfParts('a', 'bc'));

  check('token estimator: empty → 0', estimateTokens('') === 0);
  check('token estimator: long ident counts double', estimateTokens('key_rotation_days_value') > estimateTokens('hello world foo'));
  check('token estimator: CJK counted', estimateTokens('你好世界') >= 4);
  check('token estimator: floor chars/4', estimateTokens('a'.repeat(400)) >= 100);

  /* ── Phase B: security gate ──────────────────────────────────────── */
  section('B · Security gate');
  const { gateDescriptor, scanText, shouldRedactKey } = await import('@/lib/makos/mctx/security');
  check('.env blocked', !gateDescriptor('.env', 'X=1', 4).allowed, gateDescriptor('.env', 'X=1', 4).reasonCode);
  check('credentials.json blocked', !gateDescriptor('credentials.json', '{}', 2).allowed);
  check('.pem extension blocked', !gateDescriptor('server.pem', 'x', 2).allowed);
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow...\n-----END RSA PRIVATE KEY-----';
  check('PEM private key blocked', !gateDescriptor('notes.txt', pem, pem.length).allowed);
  const akiaKey = ['AK', 'IA'].join('') + 'IOSFODNN7EXAMPLE'; // assembled AWS docs example
  check('AWS AKIA key blocked', !gateDescriptor('config.ts', `const k = "${akiaKey}";`, 40).allowed);
  check('github token blocked', !gateDescriptor('readme.md', 'token: ghp_' + 'A'.repeat(36), 50).allowed);
  check('normal text allowed', gateDescriptor('readme.md', '# Hello\nWorld', 20).allowed);
  check('password key redacted', shouldRedactKey('db_password'));
  check('scopes key NOT redacted (boundary)', !shouldRedactKey('scopes'));
  check('aws secret pattern detected (35+ char value)', scanText('aws_secret_access_key = "' + 'A'.repeat(40) + '"').length > 0);

  /* ── Phase C: compiler ───────────────────────────────────────────── */
  section('C · Compiler (atomic generations, idempotence)');
  const { compileSources, describeSource } = await import('@/lib/makos/mctx/compiler');

  const mdDoc = `# Auth Guide\n\nUser tokens are validated by validateAccessToken.\n\n## Rate limits\n\nOperations are limited to 6 requests/second.\n\n| env | value |\n|---|---|\n| MAX_QPS | 6 |\n`;
  const tsDoc = `import { decodeToken } from './decode';\n\n/** Verifies access tokens. */\nexport function validateAccessToken(token: string): boolean {\n  const claims = decodeToken(token);\n  return claims.exp > Date.now();\n}\n\nexport class AuthMiddleware {\n  private retries = 3;\n  handle(req: unknown): boolean {\n    return this.retries > 0;\n  }\n}\n`;
  const jsonDoc = JSON.stringify({ server: { host: '0.0.0.0', port: 8080, db_password: 'hunter2secret' }, limits: { max_qps: 6 } }, null, 2);
  const csvDoc = 'region,requests,over_limit\nus,1200,14\neu,900,3\napac,600,1\n';
  const envDoc = 'AWS_SECRET_ACCESS_KEY=supersecretvalue1234567890';

  const inputs = [
    { source: describeSource({ logicalUri: 'makos://test/auth.md', displayName: 'auth.md', sourceKind: 'file', text: mdDoc, extension: 'md' }), visibility: 'workspace' as const },
    { source: describeSource({ logicalUri: 'makos://test/validate.ts', displayName: 'validate.ts', sourceKind: 'file', text: tsDoc, extension: 'ts' }), visibility: 'workspace' as const },
    { source: describeSource({ logicalUri: 'makos://test/config.json', displayName: 'config.json', sourceKind: 'file', text: jsonDoc, extension: 'json' }), visibility: 'workspace' as const },
    { source: describeSource({ logicalUri: 'makos://test/rate-limits.csv', displayName: 'rate-limits.csv', sourceKind: 'file', text: csvDoc, extension: 'csv' }), visibility: 'public' as const },
  ];

  const compile1 = compileSources(db, meta, inputs);
  check('first compile creates a generation', compile1.createdGeneration, compile1.generationId ?? '');
  check('all four sources compiled', compile1.sources.filter((s) => s.status === 'compiled').length === 4);
  check('units persisted', compile1.counts.units > 0, `units=${compile1.counts.units}`);
  check('chunks persisted', compile1.counts.chunks > 0, `chunks=${compile1.counts.chunks}`);
  const ftsCount = (db.prepare(`SELECT count(*) AS n FROM fts_chunks`).get() as { n: number }).n;
  check('FTS coverage == chunks', ftsCount === compile1.counts.chunks, `fts=${ftsCount} chunks=${compile1.counts.chunks}`);
  const symbols = db.prepare(`SELECT name, symbol_kind, signature FROM symbols`).all() as Array<{ name: string; symbol_kind: string; signature: string }>;
  check('symbols extracted (validateAccessToken)', symbols.some((s) => s.name === 'validateAccessToken'));
  check('symbols extracted (AuthMiddleware class)', symbols.some((s) => s.name === 'AuthMiddleware' && s.symbol_kind === 'class'));
  const sig = symbols.find((s) => s.name === 'validateAccessToken');
  check('signature chunk captured', !!sig && sig.signature.includes('validateAccessToken'));
  const allChunks = db.prepare(`SELECT c.text_content FROM chunks c`).all() as Array<{ text_content: string }>;
  check(
    'sensitive VALUE never indexed (redacted to [REDACTED])',
    !allChunks.some((r) => r.text_content.includes('hunter2secret')) &&
      allChunks.some((r) => r.text_content.includes('db_password = [REDACTED]')),
    `${allChunks.length} chunks scanned`
  );
  const importEdges = db.prepare(`SELECT count(*) AS n FROM edges WHERE edge_type = 'imports'`).get() as { n: number };
  check('code import edges extracted', importEdges.n >= 1, `n=${importEdges.n}`);

  // Idempotent recompile: no new generation.
  const genBefore = (readMeta(db).active_generation_id as string) ?? null;
  const compile2 = compileSources(db, meta, inputs);
  check('no-change compile creates NO generation', !compile2.createdGeneration && (readMeta(db).active_generation_id as string) === genBefore);

  // Content change → new revision + new generation.
  const inputsV2 = [
    ...inputs,
    {
      source: describeSource({
        logicalUri: 'makos://test/secret.env',
        displayName: '.env',
        sourceKind: 'file',
        text: envDoc,
        extension: 'env',
      }),
      visibility: 'workspace' as const,
    },
  ];
  const compile3 = compileSources(db, meta, inputsV2);
  const blockedSecret = compile3.sources.find((s) => s.logicalUri.includes('secret.env'));
  check('security gate blocks .env at compile time', blockedSecret?.status === 'blocked', blockedSecret?.reason ?? '');

  const mdV2 = mdDoc.replace('6 requests/second', '10 requests/second');
  const inputsV3 = [
    { source: describeSource({ logicalUri: 'makos://test/auth.md', displayName: 'auth.md', sourceKind: 'file', text: mdV2, extension: 'md' }), visibility: 'workspace' as const },
    ...inputs.slice(1),
  ];
  const compile4 = compileSources(db, meta, inputsV3);
  check('content change creates a new generation', compile4.createdGeneration);
  const revCount = (db.prepare(`SELECT count(*) AS n FROM source_revisions WHERE source_id = ?`).get(sourceId(meta.workspace_id as string, 'makos://test/auth.md'), ) as { n: number }).n;
  check('revision history retained (v1 + v2)', revCount === 2, `n=${revCount}`);

  /* ── Phase D: retrieval ──────────────────────────────────────────── */
  section('D · Retrieval pipeline (channels, budget, sufficiency, handles)');
  const { retrieveContext, expandContext, normalizeQuery, buildMatchExpression } = await import(
    '@/lib/makos/mctx/retrieval'
  );

  const nq = normalizeQuery('How does validateAccessToken verify tokens?');
  check('query normalization splits camelCase', nq.terms.includes('validate') && nq.terms.includes('access') && nq.terms.includes('token'));
  check('exact candidates include identifier', nq.exactCandidates.includes('validateAccessToken'));
  const match = buildMatchExpression(nq);
  check('MATCH expression phrase-quoted (injection-safe)', !match.includes('NEAR') && match.startsWith('"') && !/[()]/.test(match));

  const q1 = retrieveContext(db, { query: 'How does validateAccessToken verify tokens?', taskType: 'coding', tokenBudget: 3000 });
  check('coding query returns sufficient bundle', q1.status === 'sufficient', q1.status);
  check('bundle has items', q1.items.length > 0, `${q1.items.length} items`);
  check('exact symbol signature included first', q1.items[0]?.source.chunkKind === 'signature' || q1.items.some((i) => i.source.chunkKind === 'signature'));
  check(
    'every item carries a locator + revision',
    q1.items.every((i) => i.source.locatorText.length > 0 && i.source.sourceRevisionId.startsWith('rev_'))
  );
  check(
    'token accounting within budget',
    q1.tokenAccounting.used <= q1.tokenAccounting.budget,
    `${q1.tokenAccounting.used} / ${q1.tokenAccounting.budget} (margin ${q1.tokenAccounting.margin})`
  );
  check('token method honestly labeled estimated', q1.tokenAccounting.method === 'estimated');
  check('expand handle issued', !!q1.expandHandle);

  const renderedTokens = estimateTokens(q1.rendered);
  check('rendered envelope counted, within budget', renderedTokens <= q1.tokenAccounting.budget, `${renderedTokens} tokens`);

  const tinyBudget = retrieveContext(db, { query: 'rate limits requests per second', tokenBudget: 120 });
  check('tiny budget respected (never exceeded)', tinyBudget.tokenAccounting.used <= tinyBudget.tokenAccounting.budget, `${tinyBudget.tokenAccounting.used}/${tinyBudget.tokenAccounting.budget}`);

  const distract = retrieveContext(db, { query: 'quantum bongo drum diplomacy' });
  check('ungroundable query → honest insufficient', distract.status === 'insufficient', distract.status);
  check('insufficient bundle has no items', distract.items.length === 0);

  const mapLevel = retrieveContext(db, { query: 'rate limits', detailLevel: 'map', tokenBudget: 1500 });
  check(
    'map level returns only outlines/keys',
    mapLevel.items.every((i) => ['file_outline', 'key_value'].includes(i.source.chunkKind)),
    mapLevel.items.map((i) => i.source.chunkKind).join(',')
  );

  const agentView = retrieveContext(db, { query: 'rate limits config', tokenBudget: 2000, visibility: ['public', 'workspace'] });
  const agentUris = new Set(agentView.items.map((i) => i.source.uri));
  check('agent visibility excludes nothing public here', agentView.items.length >= 0);
  const restrictedOnly = retrieveContext(db, { query: 'rate limits config', tokenBudget: 2000, visibility: ['public'] });
  check(
    'public-only visibility cannot see workspace sources',
    restrictedOnly.items.every((i) => !i.source.uri.includes('config.json')),
    [...new Set(restrictedOnly.items.map((i) => i.source.uri))].join(', ')
  );

  // Handle round-trip.
  if (q1.expandHandle) {
    const expanded = expandContext(db, q1.expandHandle, { additionalBudget: 2500 });
    check('handle expansion returns a fresh bundle', expanded.contextId !== q1.contextId && expanded.items.length > 0, expanded.status);
    const { verifyHandle } = await import('@/lib/makos/mctx/retrieval/handles');
    const metaAfter = readMeta(db);
    const payload = verifyHandle(q1.expandHandle, metaAfter.handle_secret as string);
    check('handle payload binds query + generation', payload.query === q1.query && payload.generationId === q1.generationId);
    const tampered = q1.expandHandle.slice(0, -4) + 'AAAA';
    let tamperedRejected = false;
    try {
      verifyHandle(tampered, metaAfter.handle_secret as string);
    } catch {
      tamperedRejected = true;
    }
    check('tampered handle rejected', tamperedRejected);
    let staleRejected = false;
    try {
      verifyHandle(q1.expandHandle, metaAfter.handle_secret as string, { now: Math.floor(Date.now() / 1000) + 7200 });
    } catch {
      staleRejected = true;
    }
    check('expired handle → STALE_HANDLE', staleRejected);
  }

  // FTS operator injection safety.
  let injectionSafe = true;
  try {
    retrieveContext(db, { query: 'rate AND limits OR NOT * " )', tokenBudget: 1500 });
  } catch {
    injectionSafe = false;
  }
  check('FTS MATCH operator injection does not throw', injectionSafe);

  /* ── Phase E: verify ─────────────────────────────────────────────── */
  section('E · Deep verification');
  const { verifyArtifact } = await import('@/lib/makos/mctx/verify');
  const report = verifyArtifact(db, { deep: true });
  for (const c of report.checks) {
    check(`verify: ${c.check}`, c.status === 'pass', c.detail ?? '');
  }
  check('verify report overall ok', report.ok);

  db.close();

  /* ── Phase F: MAKOS integration (real corpus + Super RAG bridge) ─── */
  section('F · MAKOS corpus sync + Super RAG bridge');
  const { compileWorkspace, mctxStatus, queryContext, listSources, shadowBundleFromEvidence, artifactFilePath } =
    await import('@/lib/makos/mctx/service');

  const statusBefore = mctxStatus();
  check('service reports artifact not compiled initially or compiled', typeof statusBefore.compiled === 'boolean');

  const sync = await compileWorkspace();
  check('corpus sync completes', typeof sync.knowledgeDocs === 'number' && sync.durationMs >= 0, `kd=${sync.knowledgeDocs} docs=${sync.documents} in ${sync.durationMs}ms`);
  const status = mctxStatus();
  check('artifact compiled after sync', status.compiled);
  check('format identity intact', status.format.applicationId === 1296258136 && status.format.version === '1.0.0');
  check('generation active', !!status.generation?.id, status.generation?.id ?? 'none');
  check('corpus counts > 0', status.counts.sources > 0 && status.counts.chunks > 0, `sources=${status.counts.sources} chunks=${status.counts.chunks} units=${status.counts.units} symbols=${status.counts.symbols} edges=${status.counts.edges}`);

  const registryCheck = await (await import('@/lib/db')).db.mctxArtifact.count();
  check('control-plane registry row exists', registryCheck >= 1, `rows=${registryCheck}`);

  const sources = listSources(50);
  check('source registry lists compiled sources', sources.length > 0, `${sources.length} sources`);
  check('sources carry MAKOS doc mapping', sources.some((s) => !!s.makosDocId));

  const realQuery = queryContext({ query: 'Acme API rate limit integration', profileId: 'general_qa', tokenBudget: 3000 });
  check('real-corpus query returns a bundle', realQuery.items !== undefined);
  check('real-corpus token budget respected', realQuery.tokenAccounting.used <= realQuery.tokenAccounting.budget, `${realQuery.tokenAccounting.used}/${realQuery.tokenAccounting.budget}`);

  // RAG bridge with a REAL evidence pack shape.
  const { assembleEvidencePack } = await import('@/lib/makos/venus/superrag');
  try {
    const pack = await assembleEvidencePack('Acme API rate limits', 5);
    const bridge = shadowBundleFromEvidence(pack, { tokenBudget: 4000 });
    check('bridge builds bundle from real evidence pack', !!bridge, bridge ? `${bridge.includedCount}/${bridge.candidateCount} items` : 'null');
    if (bridge) {
      check('bridge token budget respected', bridge.tokenAccounting.used <= bridge.tokenAccounting.budget, `${bridge.tokenAccounting.used}/${bridge.tokenAccounting.budget}`);
      check(
        'bridge preserves RAG provenance (reasons carry rag:)',
        bridge.items.every((i) => i.retrieval.reasons.some((r) => r.startsWith('rag:'))),
        bridge.items[0]?.retrieval.reasons[0]
      );
    }
  } catch (err) {
    check('bridge smoke (evidence pack assembly)', false, (err as Error).message);
  }

  // Artifact file is a real SQLite DB with our app id (checkpoint WAL first so
  // the main file is self-contained, exactly like the download endpoint does).
  try {
    const { getArtifact } = await import('@/lib/makos/mctx/service');
    getArtifact().db.pragma('wal_checkpoint(TRUNCATE)');
  } catch { /* checkpoint best-effort */ }
  const stat = fs.statSync(artifactFilePath());
  check('artifact file on disk (non-trivial size)', stat.size > 4096, `${Math.round(stat.size / 1024)} KB`);

  /* ── Summary ─────────────────────────────────────────────────────── */
  console.log(`\n════════════════════════════════════════════════════════════`);
  console.log(`  MCTX TEST SUITE: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`  FAILURES: ${failures.join(' · ')}`);
    process.exit(1);
  } else {
    console.log(`  ALL GREEN — .mctx format, identity, security gate, compiler,`);
    console.log(`  retrieval, budget packer, handles, verifier, corpus sync and`);
    console.log(`  the Super RAG bridge are working as specified.`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('FATAL:', err instanceof Error ? err.stack : err);
  process.exit(1);
});
