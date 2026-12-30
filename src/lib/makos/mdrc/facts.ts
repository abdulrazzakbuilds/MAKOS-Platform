/**
 * MDRC fact store — typed assertions with truth status, temporal validity,
 * provenance, evidence refs and contradiction handling.
 *
 * PRD §6.3 fact model · §6.5 open-world semantics · §6.6 truth states ·
 * §6.9 temporal model (valid + transaction time) · §6.10 contradictions ·
 * §6.11 append/version-aware updates (never destructive overwrites).
 */

import { db } from '@/lib/db';
import {
  MdrcError,
  contentHash,
  factId as newFactId,
  isoOrNull,
  predicateKey,
  validAt,
  type FactObject,
  type FactStatus,
  type ValidTime,
} from './kernel';
import {
  classesDisjoint,
  entailedClass,
  loadOntologySnapshot,
  type OntologySnapshot,
} from './ontology';

export interface FactInput {
  domainKey: string;
  subject: string; // entity URI or plain entity key resolved via ontology
  predicate: string; // short form; prefixed with domain on store
  object: FactObject;
  sourceType?: 'DATA_ENGINE' | 'USER' | 'SUPER_RAG' | 'RULE' | 'SYSTEM';
  sourceRef?: string;
  evidenceRefs?: string[];
  validTime?: ValidTime;
  accessScope?: string;
  derivedByRule?: string;
  derivation?: string[]; // supporting fact ids (for DERIVED)
  truthStatus?: FactStatus;
}

export interface StoredFact {
  id: string;
  domainId: string;
  domainKey: string;
  subject: string;
  predicate: string;
  object: FactObject;
  truthStatus: FactStatus;
  sourceType: string;
  sourceRef: string;
  evidenceRefs: string[];
  validTime: ValidTime;
  transactionTime: string;
  knowledgeVersion: string;
  accessScope: string;
  integrityHash: string;
  derivedByRule: string;
  derivation: string[];
  supersededById: string;
}

export interface FactQuery {
  domainKey: string;
  subject?: string;
  predicate?: string;
  /** Only facts valid at this moment (default now). Pass null to ignore time. */
  asOf?: Date | null;
  includeDerived?: boolean;
  includeRetracted?: boolean;
  limit?: number;
}

// ─── Assertion (with ontology shape + type validation, conflict detection) ───

export interface AssertResult {
  fact: StoredFact;
  contradiction: ContradictionInfo | null;
  superseded: string[]; // fact ids superseded by this assertion
}

export interface ContradictionInfo {
  withFactIds: string[];
  resolution: 'SUPERSEDED' | 'CONFLICT_PRESERVED' | 'OPEN_WORLD_NO_CLASH';
  note: string;
}

export async function assertFact(input: FactInput, snapshot?: OntologySnapshot): Promise<AssertResult> {
  const onto = snapshot ?? (await loadOntologySnapshot(input.domainKey));
  const predicate = predicateKey(input.domainKey, input.predicate);
  const prop = onto.properties[predicate] ?? onto.properties[input.predicate];
  if (!prop) {
    throw new MdrcError('VALIDATION_FAILED', `unknown predicate "${input.predicate}" in domain ${input.domainKey}`);
  }

  // Resolve subject entity + class check (PRD §6.7 domain/range).
  const subject = input.subject.includes('://') || input.subject.startsWith('entity:')
    ? input.subject
    : `makos://local/${input.domainKey}/entity/${prop.domainClass?.toLowerCase() ?? 'thing'}/${input.subject}`;
  if (prop.domainClass) {
    const subj = await db.mdrcEntity.findUnique({ where: { id: subject } });
    if (subj && !entailedClass(onto, subj.classKey, prop.domainClass)) {
      throw new MdrcError(
        'VALIDATION_FAILED',
        `subject ${subject} class ${subj.classKey} is not a ${prop.domainClass}`,
      );
    }
  }

  // Type + shape validation of the object.
  const object = validateObject(prop, input.object);

  // Object-property range check.
  if (prop.kind === 'object') {
    const target = await db.mdrcEntity.findUnique({ where: { id: object.value } });
    if (target && prop.rangeClass && !entailedClass(onto, target.classKey, prop.rangeClass)) {
      throw new MdrcError(
        'VALIDATION_FAILED',
        `object ${object.value} class ${target.classKey} is not a ${prop.rangeClass}`,
      );
    }
    if (target && onto.classes[target.classKey]) {
      const subjectEntity = await db.mdrcEntity.findUnique({ where: { id: subject } });
      if (subjectEntity && classesDisjoint(onto, subjectEntity.classKey, target.classKey)) {
        throw new MdrcError(
          'VALIDATION_FAILED',
          `${subjectEntity.classKey} and ${target.classKey} are disjoint`,
        );
      }
    }
  }

  // Closed-world predicates (explicit CWA — PRD §6.5): single active value.
  // Open-world predicates: multiple claims coexist; clash detection below.
  const asOf = new Date();
  const existing = await db.mdrcFact.findMany({
    where: {
      domainId: onto.domainId,
      subject,
      predicate,
      truthStatus: { in: ['ASSERTED', 'DERIVED', 'CONFLICT'] },
    },
    orderBy: { createdAt: 'desc' },
  });
  const liveExisting = existing.filter((f) =>
    validAt({ from: isoOrNull(f.validFrom), to: isoOrNull(f.validTo) }, asOf),
  );

  // Contradiction detection (PRD §6.10): same subject+predicate, incompatible object,
  // overlapping valid time, and neither is a declared supersession.
  const clashing = liveExisting.filter(
    (f) =>
      f.objectJson !== JSON.stringify(object) &&
      !(
        input.validTime?.to &&
        f.validFrom &&
        new Date(f.validFrom) >= new Date(input.validTime.to)
      ),
  );

  const id = newFactId();
  const truthStatus: FactStatus = clashing.length > 0 ? 'CONFLICT' : (input.truthStatus ?? 'ASSERTED');
  const knowledgeVersion = onto.knowledgeVersion;

  const fact = await db.mdrcFact.create({
    data: {
      id,
      domainId: onto.domainId,
      subject,
      predicate,
      objectJson: JSON.stringify(object),
      truthStatus,
      sourceType: input.sourceType ?? 'USER',
      sourceRef: input.sourceRef ?? '',
      evidenceJson: JSON.stringify(input.evidenceRefs ?? []),
      validFrom: input.validTime?.from ? new Date(input.validTime.from) : null,
      validTo: input.validTime?.to ? new Date(input.validTime.to) : null,
      knowledgeVersion,
      accessScope: input.accessScope ?? '*',
      integrityHash: contentHash({ subject, predicate, object, knowledgeVersion }),
      derivedByRule: input.derivedByRule ?? '',
      derivationJson: JSON.stringify(input.derivation ?? []),
      createdAt: new Date(),
    },
  });

  // Mark clash partners CONFLICT too (preserved, not dropped — PRD §6.10).
  if (clashing.length > 0) {
    for (const c of clashing) {
      if (c.truthStatus !== 'CONFLICT') {
        await db.mdrcFact.update({ where: { id: c.id }, data: { truthStatus: 'CONFLICT' } });
      }
    }
  }

  // Explicit supersession: caller may pass validTime.to on old fact via supersede().
  const result: AssertResult = {
    fact: deserializeFact(fact, input.domainKey),
    contradiction:
      clashing.length > 0
        ? {
            withFactIds: clashing.map((c) => c.id),
            resolution: 'CONFLICT_PRESERVED',
            note: `${clashing.length} incompatible live claim(s) preserved as CONFLICT`,
          }
        : null,
    superseded: [],
  };
  return result;
}

function validateObject(prop: { kind: string; datatype?: string; enumValues?: string[] }, obj: FactObject): FactObject {
  const datatype = prop.datatype ?? (prop.kind === 'object' ? 'string' : 'string');
  const value = String(obj.value);
  if (datatype === 'integer' && !/^-?\d+$/.test(value)) {
    throw new MdrcError('VALIDATION_FAILED', `integer expected, got "${value}"`);
  }
  if (datatype === 'decimal' && !/^-?\d+(\.\d+)?$/.test(value)) {
    throw new MdrcError('VALIDATION_FAILED', `decimal expected, got "${value}"`);
  }
  if (datatype === 'boolean' && !['true', 'false'].includes(value)) {
    throw new MdrcError('VALIDATION_FAILED', `boolean expected, got "${value}"`);
  }
  if (datatype === 'date' && !isoOrNull(value)) {
    throw new MdrcError('VALIDATION_FAILED', `date expected, got "${value}"`);
  }
  if (datatype === 'enum' && prop.enumValues && !prop.enumValues.includes(value)) {
    throw new MdrcError('VALIDATION_FAILED', `"${value}" not in enum [${prop.enumValues.join(', ')}]`);
  }
  const dt = datatype as FactObject['datatype'];
  return { datatype: dt, value, ...(obj.unit ? { unit: obj.unit } : {}) };
}

// ─── Queries ───

export async function queryFacts(q: FactQuery): Promise<StoredFact[]> {
  const onto = await loadOntologySnapshot(q.domainKey);
  const predicate = q.predicate ? predicateKey(q.domainKey, q.predicate) : undefined;
  const where = {
    domainId: onto.domainId,
    ...(q.subject ? { subject: q.subject } : {}),
    ...(predicate ? { predicate } : {}),
    ...(!q.includeRetracted ? { truthStatus: { in: ['ASSERTED', 'DERIVED', 'CONFLICT'] } } : {}),
  };
  const rows = await db.mdrcFact.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: q.limit ?? 200,
  });
  const asOf = q.asOf === null ? null : (q.asOf ?? new Date());
  return rows
    .filter((f) => (asOf ? validAt({ from: isoOrNull(f.validFrom), to: isoOrNull(f.validTo) }, asOf) : true))
    .filter((f) => (q.includeDerived === false ? f.truthStatus !== 'DERIVED' : true))
    .map((f) => deserializeFact(f, q.domainKey));
}

export function deserializeFact(
  f: {
    id: string;
    subject: string;
    predicate: string;
    objectJson: string;
    truthStatus: string;
    sourceType: string;
    sourceRef: string;
    evidenceJson: string;
    validFrom: Date | null;
    validTo: Date | null;
    transactionTime: Date;
    knowledgeVersion: string;
    accessScope: string;
    integrityHash: string;
    derivedByRule: string;
    derivationJson: string;
    supersededById: string;
  },
  domainKey: string,
): StoredFact {
  return {
    id: f.id,
    domainId: domainKey,
    domainKey,
    subject: f.subject,
    predicate: f.predicate,
    object: JSON.parse(f.objectJson) as FactObject,
    truthStatus: f.truthStatus as FactStatus,
    sourceType: f.sourceType,
    sourceRef: f.sourceRef,
    evidenceRefs: JSON.parse(f.evidenceJson) as string[],
    validTime: { from: isoOrNull(f.validFrom), to: isoOrNull(f.validTo) },
    transactionTime: f.transactionTime.toISOString(),
    knowledgeVersion: f.knowledgeVersion,
    accessScope: f.accessScope,
    integrityHash: f.integrityHash,
    derivedByRule: f.derivedByRule,
    derivation: JSON.parse(f.derivationJson) as string[],
    supersededById: f.supersededById,
  };
}

// ─── Retraction / supersession (append-aware — PRD §6.9/§6.11) ───

export async function supersedeFact(factId: string, byFactId: string): Promise<void> {
  await db.mdrcFact.update({
    where: { id: factId },
    data: { truthStatus: 'SUPERSEDED', supersededById: byFactId },
  });
}

export async function retractFact(factId: string): Promise<void> {
  await db.mdrcFact.update({ where: { id: factId }, data: { truthStatus: 'RETRACTED' } });
}

/** What was true/known at a past moment? (valid + transaction time, PRD §6.9) */
export async function factsAsOf(domainKey: string, moment: Date): Promise<StoredFact[]> {
  return queryFacts({ domainKey, asOf: moment });
}

/** Resolve a single predicate value for a subject — the fact-level read the rule
 *  engine uses. Returns null when no live claim exists (UNKNOWN — never false). */
export async function resolveFactValue(
  domainKey: string,
  subject: string,
  predicate: string,
  asOf: Date = new Date(),
): Promise<{ value: string; datatype: string; factIds: string[]; conflict: boolean } | null> {
  const facts = await queryFacts({ domainKey, subject, predicate, asOf });
  if (facts.length === 0) return null;
  const values = [...new Set(facts.map((f) => f.object.value))];
  return {
    value: values[0],
    datatype: facts[0].object.datatype,
    factIds: facts.map((f) => f.id),
    conflict: values.length > 1 || facts.some((f) => f.truthStatus === 'CONFLICT'),
  };
}

/** Contradiction listing for the UI / API. */
export async function listContradictions(domainKey: string): Promise<
  Array<{ predicate: string; subject: string; claims: StoredFact[] }>
> {
  const onto = await loadOntologySnapshot(domainKey);
  const rows = await db.mdrcFact.findMany({
    where: { domainId: onto.domainId, truthStatus: 'CONFLICT' },
    orderBy: [{ subject: 'asc' }, { createdAt: 'asc' }],
  });
  const groups = new Map<string, StoredFact[]>();
  for (const r of rows) {
    const key = `${r.subject}|${r.predicate}`;
    const arr = groups.get(key) ?? [];
    arr.push(deserializeFact(r, domainKey));
    groups.set(key, arr);
  }
  return [...groups.entries()].map(([k, claims]) => {
    const [subject, predicate] = k.split('|');
    return { subject, predicate, claims };
  });
}

/** Approve one side of a contradiction (operator decision — PRD §6.10.7). */
export async function resolveContradiction(
  domainKey: string,
  keepFactId: string,
): Promise<{ superseded: string[] }> {
  const keep = await db.mdrcFact.findUnique({ where: { id: keepFactId } });
  if (!keep) throw new MdrcError('NOT_FOUND', `fact ${keepFactId} not found`);
  const clash = await db.mdrcFact.findMany({
    where: {
      domainId: keep.domainId,
      subject: keep.subject,
      predicate: keep.predicate,
      truthStatus: 'CONFLICT',
      id: { not: keepFactId },
    },
  });
  for (const c of clash) await supersedeFact(c.id, keepFactId);
  await db.mdrcFact.update({ where: { id: keepFactId }, data: { truthStatus: 'ASSERTED' } });
  return { superseded: clash.map((c) => c.id) };
}
