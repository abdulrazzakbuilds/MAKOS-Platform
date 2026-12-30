/**
 * MDRC HTN task-method registry — PRD §10. Methods are typed, versioned and
 * immutable once published. A method decomposes a goal into subtasks
 * (composite methods or primitive capability steps) with dependencies,
 * preconditions, postconditions and a failure policy.
 */

import { db } from '@/lib/db';
import { MdrcError, contentHash } from '../kernel';

export interface MethodSubtask {
  id: string;
  /** Composite: reference to another method id. */
  method?: string;
  /** Primitive: capability key bound to this step. */
  capability?: string;
  inputs?: Record<string, string>; // template values, may reference goal args
  dependsOn: string[];
  postcondition?: string;
}

export interface MethodDefinition {
  id: string; // method:procurement.monthly_audit
  domainKey: string;
  version: string;
  goalPredicate: string; // procurement.audit.completed
  goalArgs?: string[];
  preconditions?: Record<string, unknown>;
  subtasks: MethodSubtask[];
  postconditions?: Record<string, unknown>;
  failurePolicy?: Record<string, string>;
  status?: 'draft' | 'active' | 'retired';
}

export interface PublishedMethod extends MethodDefinition {
  sourceHash: string;
}

export function compileMethod(def: MethodDefinition): PublishedMethod {
  const errors: string[] = [];
  if (!def.id?.startsWith('method:')) errors.push('id must start with "method:"');
  if (!def.goalPredicate?.includes('.')) errors.push('goalPredicate must be domain.predicate');
  const ids = new Set<string>();
  for (const st of def.subtasks ?? []) {
    if (!st.id) errors.push('subtask id required');
    if (ids.has(st.id)) errors.push(`duplicate subtask id ${st.id}`);
    ids.add(st.id);
    if (!st.method && !st.capability) errors.push(`subtask ${st.id} needs a method or capability`);
    if (st.method && st.capability) errors.push(`subtask ${st.id} cannot be both composite and primitive`);
    for (const dep of st.dependsOn ?? []) {
      if (!ids.has(dep)) errors.push(`subtask ${st.id} depends on unknown/future subtask ${dep}`);
    }
  }
  if ((def.subtasks?.length ?? 0) === 0) errors.push('method needs at least one subtask');
  if (errors.length > 0) {
    throw new MdrcError('VALIDATION_FAILED', `method "${def.id}" failed to compile`, { errors });
  }
  return {
    ...def,
    status: def.status ?? 'active',
    preconditions: def.preconditions ?? {},
    postconditions: def.postconditions ?? {},
    failurePolicy: def.failurePolicy ?? {},
    sourceHash: contentHash(def),
  };
}

export async function publishMethod(method: PublishedMethod): Promise<{ id: string; version: string }> {
  const domain = await db.mdrcDomain.findFirst({ where: { key: method.domainKey } });
  if (!domain) throw new MdrcError('NOT_FOUND', `domain "${method.domainKey}" not registered`);
  const existing = await db.mdrcTaskMethod.findFirst({
    where: { id: method.id, version: method.version, domainId: domain.id },
  });
  if (existing) return { id: method.id, version: method.version }; // immutable once published
  await db.mdrcTaskMethod.create({
    data: {
      id: method.id,
      domainId: domain.id,
      version: method.version,
      goalPredicate: method.goalPredicate,
      goalArgsJson: JSON.stringify(method.goalArgs ?? []),
      preconditionsJson: JSON.stringify(method.preconditions ?? {}),
      subtasksJson: JSON.stringify(method.subtasks),
      postconditionsJson: JSON.stringify(method.postconditions ?? {}),
      failurePolicyJson: JSON.stringify(method.failurePolicy ?? {}),
      status: method.status ?? 'active',
    },
  });
  return { id: method.id, version: method.version };
}

export async function loadMethod(id: string, version = 'latest'): Promise<PublishedMethod | null> {
  const rows = await db.mdrcTaskMethod.findMany({ where: { id } });
  if (rows.length === 0) return null;
  const row =
    version === 'latest'
      ? rows.sort((a, b) => b.version.localeCompare(a.version))[0]
      : rows.find((r) => r.version === version);
  if (!row) return null;
  const domain = await db.mdrcDomain.findUnique({ where: { id: row.domainId } });
  return {
    id: row.id,
    domainKey: domain?.key ?? '',
    version: row.version,
    goalPredicate: row.goalPredicate,
    goalArgs: JSON.parse(row.goalArgsJson) as string[],
    preconditions: JSON.parse(row.preconditionsJson) as Record<string, unknown>,
    subtasks: JSON.parse(row.subtasksJson) as MethodSubtask[],
    postconditions: JSON.parse(row.postconditionsJson) as Record<string, unknown>,
    failurePolicy: JSON.parse(row.failurePolicyJson) as Record<string, string>,
    status: row.status as 'draft' | 'active' | 'retired',
    sourceHash: '',
  };
}

/** Find active methods that can achieve a goal predicate. */
export async function findMethodsForGoal(domainId: string, goalPredicate: string): Promise<PublishedMethod[]> {
  const rows = await db.mdrcTaskMethod.findMany({
    where: { domainId, goalPredicate, status: 'active' },
  });
  const domain = await db.mdrcDomain.findUnique({ where: { id: domainId } });
  return rows
    .sort((a, b) => b.version.localeCompare(a.version))
    .map((row) => ({
      id: row.id,
      domainKey: domain?.key ?? '',
      version: row.version,
      goalPredicate: row.goalPredicate,
      goalArgs: JSON.parse(row.goalArgsJson) as string[],
      preconditions: JSON.parse(row.preconditionsJson) as Record<string, unknown>,
      subtasks: JSON.parse(row.subtasksJson) as MethodSubtask[],
      postconditions: JSON.parse(row.postconditionsJson) as Record<string, unknown>,
      failurePolicy: JSON.parse(row.failurePolicyJson) as Record<string, string>,
      status: row.status as 'draft' | 'active' | 'retired',
      sourceHash: '',
    }));
}
