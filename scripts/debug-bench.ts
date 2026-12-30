/**
 * Debug: run the MDRC rule bench directly and print failures.
 */
import { db } from '../src/lib/db';
import { runBench } from '../src/lib/makos/mdrc/rules/bench';
import { procurementRules } from '../src/lib/makos/mdrc/bootstrap';
import { defaultBenchFixtures } from '../src/lib/makos/mdrc/bootstrap';

async function main() {
  const rules = procurementRules().map((r) => ({ ...r, domainKey: 'procurement' }));
  const fixtures = defaultBenchFixtures();
  // register the domain first (bootstrap will run the bench itself; here we only want the report)
  try {
    const result = await runBench('procurement', rules, fixtures);
    console.log('passed:', result.passed);
    for (const r of result.results) {
      console.log(`- ${r.fixture}: ${r.passed ? 'PASS' : 'FAIL'} (fired ${r.firedRules})`);
      for (const f of r.failures) console.log(`    ${f.kind}: ${f.detail}`);
    }
  } catch (err) {
    console.error('bench crashed:', err);
  } finally {
    await db.$disconnect();
  }
}

void main();
