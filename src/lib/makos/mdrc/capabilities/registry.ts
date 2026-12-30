/**
 * MDRC capability registry — typed contracts for internal functions, tools,
 * agents, models and operators. PRD §10.5/§12: capabilities declare inputs,
 * outputs, preconditions, postconditions, permissions, risk, verification.
 * Every side effect goes through this boundary (PRD §3.3 / §28.3).
 */

import { db } from '@/lib/db';
import {
  MdrcError,
  type AutonomyLevel,
  type CapabilityKind,
  type RiskClass,
} from '../kernel';
import { enforcePolicy } from '../policy';
import { trace } from '../trace';

export interface CapabilityContract {
  key: string; // procurement.collect_invoices
  label: string;
  kind: CapabilityKind;
  description: string;
  inputSchema: Record<string, string>; // field → type
  outputSchema: Record<string, string>;
  preconditions: Record<string, unknown>;
  postconditions: Record<string, unknown>;
  permissions: string[];
  riskClass: RiskClass;
  autonomyLevel: AutonomyLevel;
  sideEffects: boolean;
  deterministic: boolean;
  run: (input: Record<string, unknown>, ctx: CapabilityContext) => Promise<Record<string, unknown>>;
}

export interface CapabilityContext {
  taskId?: string;
  actor: string;
  autonomyLevel: AutonomyLevel;
  workspaceId: string;
}

/** In-memory registry seeded by builtin.ts (+bridges); persisted for inspection. */
const registry = new Map<string, CapabilityContract>();

let hydrated = false;
/**
 * Lazy rehydration: the registry lives in memory, but the runtime restarts.
 * Built-ins register on first access after boot (idempotent, no cycle — the
 * dynamic import avoids a top-level dependency loop).
 */
export async function ensureCapabilitiesRegistered(): Promise<void> {
  if (hydrated) return;
  if (registry.size === 0) {
    const { registerBuiltinCapabilities } = await import('./builtin');
    registerBuiltinCapabilities();
  }
  hydrated = true;
}

export function registerCapability(cap: CapabilityContract): void {
  registry.set(cap.key, cap);
}

export async function listCapabilities(): Promise<CapabilityContract[]> {
  await ensureCapabilitiesRegistered();
  return [...registry.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

export async function getCapability(key: string): Promise<CapabilityContract | null> {
  await ensureCapabilitiesRegistered();
  return registry.get(key) ?? null;
}

export interface InvocationResult {
  capability: string;
  output: Record<string, unknown>;
  idempotencyKey: string;
  policyEffect: string;
  traceId: string;
  durationMs: number;
}

/** Invoke a capability through the policy gate with an idempotency key. */
export async function invokeCapability(args: {
  key: string;
  input: Record<string, unknown>;
  ctx: CapabilityContext;
  idempotencyKey: string;
}): Promise<InvocationResult> {
  const cap = await getCapability(args.key);
  if (!cap) throw new MdrcError('CAPABILITY_UNAVAILABLE', `capability "${args.key}" is not registered`);
  if (cap.preconditions) {
    for (const [field, expected] of Object.entries(cap.preconditions)) {
      if (args.input[field] === undefined && expected !== undefined) {
        throw new MdrcError('VALIDATION_FAILED', `capability ${cap.key} precondition: missing input "${field}"`);
      }
      void expected;
    }
  }

  // Policy gate BEFORE execution (PRD §3.4).
  const policy = await enforcePolicy({
    actor: args.ctx.actor,
    action: cap.sideEffects ? 'execute' : 'read',
    resource: cap.key,
    riskClass: cap.riskClass,
    autonomyLevel: args.ctx.autonomyLevel,
    taskId: args.ctx.taskId,
    workspaceId: args.ctx.workspaceId,
  });

  const t0 = Date.now();
  const output = await cap.run(args.input, args.ctx);
  const durationMs = Date.now() - t0;

  const traceId = await trace({
    taskId: args.ctx.taskId,
    layer: 'capability',
    eventType: 'capability.invoked',
    payload: {
      capability: cap.key,
      riskClass: cap.riskClass,
      policyEffect: policy.effect,
      idempotencyKey: args.idempotencyKey,
      durationMs,
      outputKeys: Object.keys(output),
    },
  });

  return {
    capability: cap.key,
    output,
    idempotencyKey: args.idempotencyKey,
    policyEffect: policy.effect,
    traceId,
    durationMs,
  };
}

/** Sync the in-memory registry to the persistence layer (capability registry UI). */
export async function persistRegistry(): Promise<void> {
  await ensureCapabilitiesRegistered();
  for (const cap of registry.values()) {
    await db.mdrcCapability.upsert({
      where: { key: cap.key },
      create: {
        id: `cap:${cap.key.replace(/\./g, '_')}`,
        key: cap.key,
        label: cap.label,
        kind: cap.kind,
        description: cap.description,
        inputSchemaJson: JSON.stringify(cap.inputSchema),
        outputSchemaJson: JSON.stringify(cap.outputSchema),
        preconditionsJson: JSON.stringify(cap.preconditions),
        postconditionsJson: JSON.stringify(cap.postconditions),
        permissionsJson: JSON.stringify(cap.permissions),
        riskClass: cap.riskClass,
        autonomyLevel: cap.autonomyLevel,
        sideEffects: cap.sideEffects,
        deterministic: cap.deterministic,
        enabled: true,
        health: 'healthy',
      },
      update: {
        label: cap.label,
        description: cap.description,
        inputSchemaJson: JSON.stringify(cap.inputSchema),
        outputSchemaJson: JSON.stringify(cap.outputSchema),
        postconditionsJson: JSON.stringify(cap.postconditions),
        riskClass: cap.riskClass,
        autonomyLevel: cap.autonomyLevel,
      },
    });
  }
}

/** Capability matching for the planner: which capabilities satisfy a step? */
export interface CapabilityMatch {
  key: string;
  satisfies: string; // the postcondition it fulfills
  exact: boolean;
}

export async function matchCapabilities(needsPostcondition: string): Promise<CapabilityMatch[]> {
  await ensureCapabilitiesRegistered();
  const matches: CapabilityMatch[] = [];
  for (const cap of registry.values()) {
    const posts = Object.keys(cap.postconditions);
    if (posts.includes(needsPostcondition)) {
      matches.push({ key: cap.key, satisfies: needsPostcondition, exact: true });
    } else if (posts.some((p) => p.startsWith('*') || needsPostcondition.startsWith(p.split(':')[0]))) {
      matches.push({ key: cap.key, satisfies: needsPostcondition, exact: false });
    }
  }
  return matches.sort((a, b) => (a.exact === b.exact ? 0 : a.exact ? -1 : 1));
}
