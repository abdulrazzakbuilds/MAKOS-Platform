// One-shot enterprise demo seed: org shell + real BPI 2019 import.
// Run: npx tsx scripts/enterprise-seed.ts
import { fullSeed, demoCasePicks } from '../src/lib/makos/enterprise/seed';
import { db } from '../src/lib/db';

async function main() {
  const result = await fullSeed();
  console.log('seed done. imported =', result.imported);
  const picks = await demoCasePicks();
  console.log('demo case picks:');
  for (const p of picks) {
    console.log(` [${p.kind}] ${p.caseId} | ${p.detail.category} | amount=${p.amount} | events=${p.detail.events} | ${p.reason}`);
  }
  const counts = {
    items: await db.entPurchaseItem.count(),
    events: await db.entBpiEvent.count(),
    vendors: await db.entBpiVendor.count(),
    subsidiaries: await db.entBpiSubsidiary.count(),
    docs: await db.entPurchaseDocument.count(),
    clauses: await db.entPolicyClause.count(),
    channels: await db.entChannel.count(),
    employees: await db.entEmployee.count(),
    messages: await db.entMessage.count(),
  };
  console.log('counts:', counts);
  await (db as unknown as { $disconnect: () => Promise<void> }).$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
