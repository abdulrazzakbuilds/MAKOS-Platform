/**
 * Scratch domain management for the rule test bench. Fixtures run against an
 * isolated copy of the domain (rules + ontology) so regression tests never
 * touch production knowledge.
 */

import { db } from '@/lib/db';
import { registerDomain, loadOntologySnapshot } from '../ontology';
import { publishRule, type CompiledRule } from './schema';

export interface ScratchDomain {
  key: string;
  domainId: string;
}

export async function ensureTestDomain(
  sourceDomainKey: string,
  rules: CompiledRule[],
): Promise<ScratchDomain> {
  const key = `${sourceDomainKey}__test`;
  const source = await db.mdrcDomain.findFirst({ where: { key: sourceDomainKey } });
  if (!source) throw new Error(`source domain ${sourceDomainKey} missing for bench`);
  const onto = await loadOntologySnapshot(sourceDomainKey);

  // Register the scratch copy (validate again — PRD: definitions validated before activation).
  const def = {
    key,
    label: `${onto.key} (test)`,
    description: 'scratch copy for rule regression',
    closedWorldPredicates: onto.closedWorldPredicates,
    classes: Object.values(onto.classes).map((c) => ({
      key: c.key,
      label: c.label,
      parentKey: c.parentKey,
      disjointWith: c.disjointWith,
      abstract: c.abstract,
    })),
    properties: Object.values(onto.properties).map((p) => ({
      key: p.key,
      label: p.label,
      kind: p.kind,
      domainClass: p.domainClass,
      rangeClass: p.rangeClass,
      datatype: p.datatype,
      unit: p.unit,
      cardinality: p.cardinality,
      enumValues: p.enumValues,
      inverseOf: p.inverseOf,
      transitive: p.transitive,
    })),
  };
  const handle = await registerDomain(def, { activate: true });

  // Publish rules into the scratch domain. Physical row ids are prefixed with
  // the scratch domain key (the table PK is the logical rule id, and the same
  // rule legitimately exists in both production and scratch domains).
  for (const rule of rules) {
    await publishRule(
      { ...rule, id: `${key}::${rule.id}`, domainKey: key },
      { activate: true },
    );
  }
  // Entities: copy source entity rows so frames can bind.
  const entities = await db.mdrcEntity.findMany({ where: { domainId: source.id } });
  for (const e of entities) {
    const testId = e.id.replace(`/${sourceDomainKey}/`, `/${key}/`);
    await db.mdrcEntity.upsert({
      where: { id: testId },
      create: {
        id: testId,
        domainId: handle.id,
        classKey: e.classKey,
        label: e.label,
        externalRef: e.externalRef,
      },
      update: {},
    });
  }
  return { key, domainId: handle.id };
}

/** Seed fixture facts into the scratch domain.
 *  Fixture subjects may be full source-domain URIs (remapped into the scratch
 *  domain) or short `<Class>:<Key>` forms resolved against the ontology. */
export async function seedFixture(
  scratch: ScratchDomain,
  facts: Array<{ subject: string; predicate: string; value: string; datatype?: string }>,
): Promise<void> {
  const onto = await loadOntologySnapshot(scratch.key);
  const sourceKey = scratch.key.split('__')[0];
  for (const f of facts) {
    let subject = f.subject;
    let entityClass = '';
    if (subject.includes('://')) {
      subject = subject.replace(`/${sourceKey}/`, `/${scratch.key}/`);
      const m = /\/entity\/([A-Za-z]+)\//.exec(subject);
      entityClass = m?.[1] ?? 'thing';
      entityClass = entityClass.charAt(0).toUpperCase() + entityClass.slice(1);
    } else if (subject.includes(':')) {
      const [cls, key] = subject.split(':');
      subject = `makos://local/${scratch.key}/entity/${cls.toLowerCase()}/${key}`;
      entityClass = cls;
    }
    // Ensure the entity row exists so rule frames can bind to this subject.
    if (entityClass) {
      await db.mdrcEntity.upsert({
        where: { id: subject },
        create: {
          id: subject,
          domainId: scratch.domainId,
          classKey: entityClass,
          label: subject.split('/').pop() ?? subject,
        },
        update: {},
      });
    }
    await db.mdrcFact.create({
      data: {
        id: `fact:test:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        domainId: scratch.domainId,
        subject,
        // Stored predicates are domain-prefixed (matches assertFact/queryFacts).
        predicate: `${scratch.key}.${f.predicate}`,
        objectJson: JSON.stringify({ datatype: f.datatype ?? 'string', value: f.value }),
        truthStatus: 'ASSERTED',
        sourceType: 'USER',
        knowledgeVersion: onto.knowledgeVersion,
      },
    });
  }
}

/** Clear every fact in the scratch domain — clean slate between fixtures. */
export async function clearFixture(
  scratch: ScratchDomain,
  _facts: Array<{ subject: string; predicate: string; value: string }>,
): Promise<void> {
  void _facts;
  await db.mdrcFact.deleteMany({ where: { domainId: scratch.domainId } });
}

export async function dropTestDomain(key: string): Promise<void> {
  const domain = await db.mdrcDomain.findFirst({ where: { key } });
  if (!domain) return;
  await db.mdrcFact.deleteMany({ where: { domainId: domain.id } });
  await db.mdrcRule.deleteMany({ where: { domainId: domain.id } });
  await db.mdrcEntity.deleteMany({ where: { domainId: domain.id } });
  await db.mdrcOntologyClass.deleteMany({ where: { domainId: domain.id } });
  await db.mdrcOntologyProperty.deleteMany({ where: { domainId: domain.id } });
  await db.mdrcDomain.delete({ where: { id: domain.id } });
}
