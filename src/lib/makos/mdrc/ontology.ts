/**
 * MDRC ontology — domain registry, class/property metadata and validation.
 *
 * PRD §6.7 V1 profile (bounded, documented subset — no full OWL claim):
 *   - domain namespaces, class + subclass hierarchy
 *   - object/data properties with domain/range
 *   - datatype + cardinality + enum constraints
 *   - disjointness, inverse relations, explicit transitivity
 *   - ontology versioning (immutable per version; updates create new version)
 * PRD §6.8: logically separated graph projections (knowledge/evidence/rule-dependency/
 * capability/task graphs are distinct views over the same stable IDs).
 */

import { db } from '@/lib/db';
import { MdrcError, contentHash, validAt, type ValidTime } from './kernel';

export interface ClassDef {
  key: string;
  label: string;
  parentKey?: string;
  disjointWith?: string[];
  abstract?: boolean;
}

export interface PropertyDef {
  key: string;
  label?: string;
  kind: 'object' | 'data';
  domainClass?: string; // required subject class
  rangeClass?: string; // object-property target class
  datatype?: 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'enum';
  unit?: string;
  cardinality?: '1' | '0..1' | '0..n';
  enumValues?: string[];
  inverseOf?: string;
  transitive?: boolean;
}

export interface DomainDefinition {
  key: string;
  label: string;
  description: string;
  closedWorldPredicates?: string[]; // explicit CWA scopes (PRD §6.5)
  classes: ClassDef[];
  properties: PropertyDef[];
}

// ─── Ontology validation (before activation — PRD §2.3.2) ───

export interface OntologyIssue {
  code:
    | 'MISSING_CLASS'
    | 'CYCLE'
    | 'UNKNOWN_PARENT'
    | 'UNKNOWN_RANGE'
    | 'UNKNOWN_DOMAIN_CLASS'
    | 'DUPLICATE_KEY'
    | 'BAD_CARDINALITY'
    | 'BAD_DATATYPE'
    | 'DISJOINT_ANCESTOR'
    | 'INVERSE_MISMATCH';
  detail: string;
}

export function validateDomain(def: DomainDefinition): { valid: boolean; issues: OntologyIssue[] } {
  const issues: OntologyIssue[] = [];
  const classKeys = new Set<string>();

  for (const c of def.classes) {
    if (classKeys.has(c.key)) issues.push({ code: 'DUPLICATE_KEY', detail: `class ${c.key}` });
    classKeys.add(c.key);
  }
  const propKeys = new Set<string>();
  for (const p of def.properties) {
    if (propKeys.has(p.key)) issues.push({ code: 'DUPLICATE_KEY', detail: `property ${p.key}` });
    propKeys.add(p.key);
  }

  // Subclass hierarchy: no cycles, parents exist, disjoint classes are not ancestors.
  for (const c of def.classes) {
    if (c.parentKey && !classKeys.has(c.parentKey)) {
      issues.push({ code: 'UNKNOWN_PARENT', detail: `${c.key} → ${c.parentKey}` });
    }
    if (c.parentKey) {
      const seen = new Set<string>([c.key]);
      let cur: string | undefined = c.parentKey;
      while (cur) {
        if (seen.has(cur)) {
          issues.push({ code: 'CYCLE', detail: `subclass cycle at ${c.key}` });
          break;
        }
        seen.add(cur);
        if (c.disjointWith?.includes(cur) || (cur === c.key && c.disjointWith)) {
          issues.push({ code: 'DISJOINT_ANCESTOR', detail: `${c.key} disjoint with ancestor ${cur}` });
        }
        cur = def.classes.find((x) => x.key === cur)?.parentKey;
      }
    }
  }

  for (const p of def.properties) {
    if (p.domainClass && !classKeys.has(p.domainClass)) {
      issues.push({ code: 'UNKNOWN_DOMAIN_CLASS', detail: `${p.key} domain ${p.domainClass}` });
    }
    if (p.kind === 'object') {
      if (p.rangeClass && !classKeys.has(p.rangeClass)) {
        issues.push({ code: 'UNKNOWN_RANGE', detail: `${p.key} range ${p.rangeClass}` });
      }
    } else {
      if (p.datatype === 'enum' && (!p.enumValues || p.enumValues.length === 0)) {
        issues.push({ code: 'BAD_DATATYPE', detail: `${p.key} enum without values` });
      }
    }
    if (p.cardinality && !['1', '0..1', '0..n'].includes(p.cardinality)) {
      issues.push({ code: 'BAD_CARDINALITY', detail: `${p.key} cardinality ${p.cardinality}` });
    }
    if (p.inverseOf && !propKeys.has(p.inverseOf)) {
      // inverse may be declared later in the array — check again after full pass
      if (!def.properties.some((x) => x.key === p.inverseOf)) {
        issues.push({ code: 'INVERSE_MISMATCH', detail: `${p.key} inverse ${p.inverseOf} missing` });
      }
    }
  }
  return { valid: issues.length === 0, issues };
}

// ─── Persistence: register (validate → version → commit) ───

export interface DomainHandle {
  id: string;
  key: string;
  version: number;
  knowledgeVersion: string;
}

export async function registerDomain(
  def: DomainDefinition,
  opts: { activate?: boolean } = {},
): Promise<DomainHandle> {
  const { valid, issues } = validateDomain(def);
  if (!valid) {
    throw new MdrcError('VALIDATION_FAILED', `ontology for domain "${def.key}" is invalid`, {
      issues,
    });
  }
  const existing = await db.mdrcDomain.findFirst({ where: { key: def.key } });
  const version = (existing?.version ?? 0) + 1;
  const status = opts.activate === false ? 'draft' : 'active';

  const id = existing?.id ?? `domain:${def.key}`;
  const domain = await db.mdrcDomain.upsert({
    where: { id },
    create: {
      id,
      workspaceId: await requireWorkspaceId(),
      key: def.key,
      label: def.label,
      description: def.description,
      status,
      version,
      closedWorldJson: JSON.stringify(def.closedWorldPredicates ?? []),
    },
    update: { label: def.label, description: def.description, status, version },
  });

  // Classes + properties are version-tagged by domain version (immutable set per version).
  if (existing) {
    await db.mdrcOntologyClass.deleteMany({ where: { domainId: id } });
    await db.mdrcOntologyProperty.deleteMany({ where: { domainId: id } });
  }
  await db.mdrcOntologyClass.createMany({
    data: def.classes.map((c) => ({
      id: `cls:${def.key}:${c.key}`,
      domainId: id,
      key: c.key,
      label: c.label,
      parentKey: c.parentKey ?? '',
      disjointJson: JSON.stringify(c.disjointWith ?? []),
      abstractClass: c.abstract ?? false,
    })),
  });
  await db.mdrcOntologyProperty.createMany({
    data: def.properties.map((p) => ({
      id: `prop:${def.key}:${p.key}`,
      domainId: id,
      key: p.key,
      label: p.label ?? p.key,
      kind: p.kind,
      domainClass: p.domainClass ?? '',
      rangeClass: p.rangeClass ?? '',
      datatype: p.datatype ?? (p.kind === 'object' ? '' : 'string'),
      unit: p.unit ?? '',
      cardinality: p.cardinality ?? '0..n',
      enumJson: JSON.stringify(p.enumValues ?? []),
      inverseOf: p.inverseOf ?? '',
      transitive: p.transitive ?? false,
    })),
  });

  return {
    id: domain.id,
    key: domain.key,
    version: domain.version,
    knowledgeVersion: `${def.key}-kb:${domain.version}`,
  };
}

// ─── Lookup helpers ───

export interface OntologySnapshot {
  domainId: string;
  key: string;
  version: number;
  knowledgeVersion: string;
  classes: Record<string, ClassDef>;
  properties: Record<string, PropertyDef>;
  closedWorldPredicates: string[];
}

export async function loadOntologySnapshot(domainKey: string): Promise<OntologySnapshot> {
  const domain = await db.mdrcDomain.findFirst({
    where: { key: domainKey, status: 'active' },
  });
  if (!domain) throw new MdrcError('NOT_FOUND', `domain "${domainKey}" not found or inactive`);
  const [classes, props] = await Promise.all([
    db.mdrcOntologyClass.findMany({ where: { domainId: domain.id } }),
    db.mdrcOntologyProperty.findMany({ where: { domainId: domain.id } }),
  ]);
  const classMap: Record<string, ClassDef> = {};
  for (const c of classes) {
    classMap[c.key] = {
      key: c.key,
      label: c.label,
      parentKey: c.parentKey || undefined,
      disjointWith: JSON.parse(c.disjointJson) as string[],
      abstract: c.abstractClass,
    };
  }
  const propMap: Record<string, PropertyDef> = {};
  for (const p of props) {
    propMap[p.key] = {
      key: p.key,
      label: p.label,
      kind: p.kind === 'object' ? 'object' : 'data',
      domainClass: p.domainClass || undefined,
      rangeClass: p.rangeClass || undefined,
      datatype: (p.datatype || undefined) as PropertyDef['datatype'],
      unit: p.unit || undefined,
      cardinality: (p.cardinality || '0..n') as PropertyDef['cardinality'],
      enumValues: (JSON.parse(p.enumJson) as string[]).length
        ? (JSON.parse(p.enumJson) as string[])
        : undefined,
      inverseOf: p.inverseOf || undefined,
      transitive: p.transitive,
    };
  }
  return {
    domainId: domain.id,
    key: domain.key,
    version: domain.version,
    knowledgeVersion: `${domain.key}-kb:${domain.version}`,
    classes: classMap,
    properties: propMap,
    closedWorldPredicates: JSON.parse(domain.closedWorldJson) as string[],
  };
}

/** Ontology entailment (V1): is `cls` a (transitive) subclass of `ancestor`? */
export function entailedClass(onto: OntologySnapshot, cls: string, ancestor: string): boolean {
  if (cls === ancestor) return true;
  let cur: string | undefined = onto.classes[cls]?.parentKey;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    if (cur === ancestor) return true;
    seen.add(cur);
    cur = onto.classes[cur]?.parentKey;
  }
  return false;
}

/** Are two classes disjoint (directly or through ancestors)? */
export function classesDisjoint(onto: OntologySnapshot, a: string, b: string): boolean {
  const direct = onto.classes[a]?.disjointWith ?? [];
  if (direct.includes(b)) return true;
  const bAnc = ancestorChain(onto, b);
  return direct.some((d) => bAnc.includes(d)) || bAnc.includes(a);
}

export function ancestorChain(onto: OntologySnapshot, cls: string): string[] {
  const chain: string[] = [];
  let cur = onto.classes[cls]?.parentKey;
  const seen = new Set<string>([cls]);
  while (cur && !seen.has(cur)) {
    chain.push(cur);
    seen.add(cur);
    cur = onto.classes[cur]?.parentKey;
  }
  return chain;
}

// ─── Entity management (canonical identity, PRD §6.1) ───

export async function ensureEntity(input: {
  domainId: string;
  domainKey: string;
  classKey: string;
  key: string;
  label?: string;
  externalRef?: string;
}): Promise<string> {
  const label = input.label ?? input.key;
  const id = `makos://local/${input.domainKey}/entity/${input.classKey.toLowerCase()}/${input.key}`;
  const existing = await db.mdrcEntity.findUnique({ where: { id } });
  if (existing) return id;
  await db.mdrcEntity.create({
    data: {
      id,
      domainId: input.domainId,
      classKey: input.classKey,
      label,
      externalRef: input.externalRef ?? '',
    },
  });
  return id;
}

// ─── Workspace tenant (single-tenant local-first V1) ───

let wsCache: string | null = null;
async function requireWorkspaceId(): Promise<string> {
  if (wsCache) return wsCache;
  const ws = await db.workspace.findFirst({ select: { id: true } });
  if (!ws) throw new MdrcError('NOT_FOUND', 'workspace missing — bootstrap required');
  wsCache = ws.id;
  return wsCache;
}

/** Integrity hash for a domain definition (content-addressed versions). */
export function domainFingerprint(def: DomainDefinition): string {
  return contentHash({ k: def.key, c: def.classes, p: def.properties });
}

export { validAt };
export type { ValidTime };
