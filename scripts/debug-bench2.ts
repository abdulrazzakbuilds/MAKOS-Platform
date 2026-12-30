/**
 * Debug: seed fixture 1 in the scratch domain and trace rule frames for BEN-1.
 */
import { db } from '../src/lib/db';
import { registerDomain, loadOntologySnapshot } from '../src/lib/makos/mdrc/ontology';
import { publishRule, loadActiveRules } from '../src/lib/makos/mdrc/rules/schema';
import { runForwardChain, dbWorkingMemory } from '../src/lib/makos/mdrc/rules/engine';
import { compileRule } from '../src/lib/makos/mdrc/rules/schema';
import { procurementRules } from '../src/lib/makos/mdrc/bootstrap';
import { ensureTestDomain, seedFixture } from '../src/lib/makos/mdrc/rules/bench-store';
import { queryFacts } from '../src/lib/makos/mdrc/facts';

async function main() {
  // clean any stale scratch
  const stale = await db.mdrcDomain.findFirst({ where: { key: 'procurement__test' } });
  if (stale) {
    await db.mdrcFact.deleteMany({ where: { domainId: stale.id } });
    await db.mdrcRule.deleteMany({ where: { domainId: stale.id } });
    await db.mdrcEntity.deleteMany({ where: { domainId: stale.id } });
    await db.mdrcOntologyClass.deleteMany({ where: { domainId: stale.id } });
    await db.mdrcOntologyProperty.deleteMany({ where: { domainId: stale.id } });
    await db.mdrcDomain.delete({ where: { id: stale.id } });
  }

  const rules = procurementRules().map((r) => compileRule({ ...r, domainKey: 'procurement' }));
  const scratch = await ensureTestDomain('procurement', rules);

  await seedFixture(scratch, [
    { subject: 'Invoice:BEN-1', predicate: 'invoice.status', value: 'SUBMITTED', datatype: 'enum' },
    { subject: 'Invoice:BEN-1', predicate: 'invoice.amount_minor', value: '1000', datatype: 'integer' },
    { subject: 'Invoice:BEN-1', predicate: 'invoice.receipt_verified', value: 'true', datatype: 'boolean' },
    { subject: 'Invoice:BEN-1', predicate: 'invoice.supplier', value: 'makos://local/procurement__test/entity/supplier/SUP-001', datatype: 'string' },
    { subject: 'Invoice:BEN-1', predicate: 'invoice.purchase_order', value: 'makos://local/procurement__test/entity/purchaseorder/PO-2001', datatype: 'string' },
    { subject: 'PurchaseOrder:PO-2001', predicate: 'purchase_order.status', value: 'APPROVED', datatype: 'enum' },
    { subject: 'PurchaseOrder:PO-2001', predicate: 'purchase_order.remaining_amount_minor', value: '5000', datatype: 'integer' },
    { subject: 'Supplier:SUP-001', predicate: 'supplier.approved', value: 'true', datatype: 'boolean' },
  ]);

  // What do the facts look like?
  const facts = await queryFacts({ domainKey: scratch.key, subject: 'makos://local/procurement__test/entity/invoice/BEN-1' });
  console.log('BEN-1 facts:', facts.map((f) => `${f.predicate}=${f.object.value}`).join(' | '));

  // Entities in the scratch domain
  const entities = await db.mdrcEntity.findMany({ where: { domainId: scratch.domainId, classKey: 'Invoice' } });
  console.log('Invoice entities:', entities.map((e) => e.id.split('/').pop()).join(', '));

  // Run the chain and show BEN-1 activations
  const chain = await runForwardChain({ domainKey: scratch.key, maxPasses: 4, persistDerivations: false });
  for (const a of chain.activations) {
    const subj = Object.values(a.frame.bindings)[0];
    if (subj.includes('BEN-1')) {
      console.log(`ACT ${a.status} ${a.rule.id} subj=${subj.split('/').pop()} derives=${JSON.stringify(a.rule.then.derive)}`);
    }
  }
  const active = await loadActiveRules(scratch.key);
  console.log('active rules in scratch:', active.length);
  await db.$disconnect();
}

void main();
