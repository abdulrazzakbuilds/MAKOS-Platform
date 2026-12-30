/**
 * MDRC Expert System - forward chainer over typed facts.
 *
 * PRD §7.5: match rules against working memory, deterministic agenda
 * (priority → specificity → rule id), fire derivations, persist proof traces.
 * PRD §3.3: inference never performs external side effects - derives facts and
 * emits events only. Actual actions go through the capability path.
 */

import { db } from '@/lib/db';
import {
  MdrcError,
  derivationId,
  inferenceRunId,
  type EvalStatus,
} from '../kernel';
import { assertFact, queryFacts } from '../facts';
import {
  loadOntologySnapshot,
  type OntologySnapshot,
} from '../ontology';
import {
  agendaSort,
  loadActiveRules,
  type CompiledRule,
} from './schema';
import {
  evaluateGroup,
  type ConditionEval,
  type FactResolution,
} from './ast';
import { trace } from '../trace';

export interface WorkingMemory {
  /** Resolve role.predicate → live fact (or null = UNKNOWN). */
  resolve(domainKey: string, subject: string, predicate: string): Promise<FactResolution | null>;
  /** All live entity URIs of a class in the domain. */
  subjectsOf(domainKey: string, classKey: string): Promise<string[]>;
}

/** DB-backed working memory (the production path). */
export function dbWorkingMemory(onto: OntologySnapshot): WorkingMemory {
  return {
    async resolve(domainKey, subject, predicate) {
      const facts = await queryFacts({ domainKey, subject, predicate, limit: 5 });
      if (facts.length === 0) return null;
      const values = [...new Set(facts.map((f) => f.object.value))];
      return {
        value: facts[0].object.value,
        datatype: facts[0].object.datatype,
        factIds: facts.map((f) => f.id),
        conflict: values.length > 1 || facts.some((f) => f.truthStatus === 'CONFLICT'),
      };
    },
    async subjectsOf(domainKey, classKey) {
      const entities = await db.mdrcEntity.findMany({
        where: { domainId: onto.domainId, classKey },
      });
      return entities.map((e) => e.id);
    },
  };
}

export interface Frame {
  bindings: Record<string, string>; // role → entity URI
}

export interface RuleActivation {
  rule: CompiledRule;
  frame: Frame;
  status: 'FIRED' | 'NOT_APPLICABLE' | 'INSUFFICIENT_EVIDENCE';
  evals: ConditionEval[];
  derivedFactIds: string[];
  events: Array<{ eventType: string; level?: string; message?: string }>;
  error?: string;
}

export interface InferenceResult {
  runId: string;
  domainKey: string;
  knowledgeVersion: string;
  passes: number;
  activations: RuleActivation[];
  firedRules: number;
  derivedFactIds: string[];
  gaps: Array<{ ruleId: string; subject: string; missing: string[] }>;
  durationMs: number;
  deterministic: true;
}

/** Build frames for a rule: primary role × bindings (bounded join expansion). */
async function buildFrames(
  rule: CompiledRule,
  wm: WorkingMemory,
  onto: OntologySnapshot,
): Promise<Frame[]> {
  const roleNames = Object.keys(rule.roles ?? {});
  if (roleNames.length === 0) return [];
  const primary = roleNames[0];
  const primaryClass = rule.roles[primary];
  let subjects = await wm.subjectsOf(rule.domainKey, primaryClass);
  if (subjects.length === 0) return [];
  // Deterministic order (PRD §21.2).
  subjects = [...subjects].sort();

  let frames: Frame[] = subjects.map((s) => ({ bindings: { [primary]: s } }));

  for (const binding of rule.bindings ?? []) {
    const expanded: Frame[] = [];
    for (const frame of frames) {
      // `through` is the full role.predicate path - query it as-is.
      const res = await wm.resolve(rule.domainKey, frame.bindings[binding.through.split('.')[0]] ?? '', binding.through);
      if (!res) continue; // unbound → frame dropped (open-world: no join)
      // The object property value is the target entity URI.
      expanded.push({ bindings: { ...frame.bindings, [binding.role]: res.value } });
    }
    frames = expanded;
    if (frames.length === 0) break;
  }
  // Guard: entity-count sanity per rule (bounded, PRD §19.3 complexity limits).
  if (frames.length > 500) {
    throw new MdrcError('VALIDATION_FAILED', `rule ${rule.id} produced ${frames.length} frames (>500 limit)`);
  }
  void onto;
  return frames;
}

/**
 * Run forward chaining to fixpoint (bounded passes). Rules evaluate in agenda
 * order; each pass may derive facts that unlock later rules.
 */
export async function runForwardChain(opts: {
  domainKey: string;
  taskId?: string;
  maxPasses?: number;
  wm?: WorkingMemory;
  persistDerivations?: boolean;
}): Promise<InferenceResult> {
  const t0 = Date.now();
  const onto = await loadOntologySnapshot(opts.domainKey);
  const wm = opts.wm ?? dbWorkingMemory(onto);
  const rules = await loadActiveRules(opts.domainKey);
  const runId = inferenceRunId();

  const activations: RuleActivation[] = [];
  const gaps: InferenceResult['gaps'] = [];
  let pass = 0;
  let newDerived = 0;

  do {
    pass += 1;
    newDerived = 0;
    for (const rule of [...rules].sort(agendaSort)) {
      const frames = await buildFrames(rule, wm, onto);
      for (const frame of frames) {
        const resolver = makeResolver(rule, frame, wm);
        const { status, evals } = await evaluateGroup(rule.when, frame.bindings, resolver);
        if (status === 'TRUE') {
          const derived = await fireRule(rule, frame, evals, onto, runId, opts);
          activations.push({
            rule,
            frame,
            status: 'FIRED',
            evals,
            derivedFactIds: derived.map((d) => d.id),
            events: rule.then.emit ?? [],
          });
          newDerived += derived.length;
        } else if (status === 'FALSE') {
          activations.push({ rule, frame, status: 'NOT_APPLICABLE', evals, derivedFactIds: [], events: [] });
        } else {
          // UNKNOWN → rule outcome is its declared `otherwise` (PRD §7.3: not auto-FAIL).
          const missing = evals.filter((e) => e.status === 'UNKNOWN');
          gaps.push({
            ruleId: `${rule.id}@${rule.version}`,
            subject: frame.bindings[Object.keys(rule.roles)[0]],
            missing: missing.map((m) =>
              'condition' in m.detail && 'fact' in m.detail.condition ? m.detail.condition.fact : '?',
            ),
          });
          activations.push({
            rule,
            frame,
            status: rule.otherwise === 'CONFLICT' ? 'INSUFFICIENT_EVIDENCE' : 'INSUFFICIENT_EVIDENCE',
            evals,
            derivedFactIds: [],
            events: [],
          });
        }
      }
    }
  } while (newDerived > 0 && pass < (opts.maxPasses ?? 8));

  const result: InferenceResult = {
    runId,
    domainKey: opts.domainKey,
    knowledgeVersion: onto.knowledgeVersion,
    passes: pass,
    activations,
    firedRules: activations.filter((a) => a.status === 'FIRED').length,
    derivedFactIds: activations.flatMap((a) => a.derivedFactIds),
    gaps,
    durationMs: Date.now() - t0,
    deterministic: true,
  };

  await db.mdrcInferenceRun.create({
    data: {
      id: runId,
      domainId: onto.domainId,
      mode: 'forward',
      snapshotVersion: onto.knowledgeVersion,
      resultJson: JSON.stringify({
        passes: result.passes,
        fired: result.firedRules,
        gaps: result.gaps.length,
        activations: activations.length,
      }),
      firedRules: result.firedRules,
      derivedFacts: result.derivedFactIds.length,
      durationMs: result.durationMs,
    },
  });
  await trace({
    taskId: opts.taskId,
    layer: 'expert',
    eventType: 'inference.forward.completed',
    payload: {
      runId,
      knowledgeVersion: onto.knowledgeVersion,
      firedRules: result.firedRules,
      gaps: result.gaps.length,
      durationMs: result.durationMs,
      rulesConsidered: rules.length,
    },
  });
  return result;
}

function makeResolver(
  rule: CompiledRule,
  frame: Frame,
  wm: WorkingMemory,
) {
  return async (role: string, predicate: string): Promise<FactResolution | null> => {
    const subject = frame.bindings[role];
    if (!subject) return null;
    // The condition path is `role.predicate`; the stored predicate is the full
    // class-scoped key, so reconstruct it from the role.
    return wm.resolve(rule.domainKey, subject, `${role}.${predicate}`);
  };
}

/** Fire one activation: derive facts (typed, ontology-checked) + record derivation proof. */
async function fireRule(
  rule: CompiledRule,
  frame: Frame,
  evals: ConditionEval[],
  onto: OntologySnapshot,
  runId: string,
  opts: { taskId?: string; persistDerivations?: boolean },
): Promise<Array<{ id: string }>> {
  const derived: Array<{ id: string }> = [];
  const inputFactIds = [
    ...new Set(
      evals
        .map((e) => e.detail.resolved?.factIds ?? [])
        .flat(),
    ),
  ];
  const primaryRole = Object.keys(rule.roles)[0];

  for (const action of rule.then.derive) {
    const [role] = action.predicate.split('.');
    const predicate = action.predicate; // full class.predicate (ontology key)
    const subject = frame.bindings[role] ?? frame.bindings[primaryRole];
    // Idempotence within a run: skip if this derived fact already exists live
    // from the same rule (truth maintenance keeps derivations unique).
    const existing = await queryFacts({
      domainKey: rule.domainKey,
      subject,
      predicate,
      limit: 10,
    });
    const alreadyDerived = existing.some((f) => f.derivedByRule === `${rule.id}@${rule.version}`);
    if (alreadyDerived) continue;

    const asserted = await assertFact(
      {
        domainKey: rule.domainKey,
        subject,
        predicate,
        object: { datatype: action.datatype ?? 'enum', value: String(action.value) },
        sourceType: 'RULE',
        sourceRef: `${rule.id}@${rule.version}`,
        truthStatus: 'DERIVED',
        derivedByRule: `${rule.id}@${rule.version}`,
        derivation: inputFactIds,
      },
      onto,
    );
    derived.push({ id: asserted.fact.id });

    if (opts.persistDerivations !== false) {
      await db.mdrcDerivation.create({
        data: {
          id: derivationId(),
          runId,
          ruleId: rule.id,
          ruleVersion: rule.version,
          derivedFactId: asserted.fact.id,
          inputFactIdsJson: JSON.stringify(inputFactIds),
          proofJson: JSON.stringify({
            rule: `${rule.id}@${rule.version}`,
            explanation: rule.explanation,
            antecedents: evals.map((e) => ({
              fact: 'condition' in e.detail && 'fact' in e.detail.condition ? e.detail.condition.fact : '?',
              status: e.status,
              value: e.detail.resolved?.value ?? null,
              factIds: e.detail.resolved?.factIds ?? [],
            })),
            frame: frame.bindings,
          }),
        },
      });
    }
  }
  return derived;
}

/** Eval-status view of a predicate for an entity - the rule-level read API. */
export async function evaluatePredicateForSubject(
  domainKey: string,
  subject: string,
  predicate: string,
): Promise<EvalStatus> {
  const facts = await queryFacts({ domainKey, subject, predicate, limit: 5 });
  if (facts.length === 0) return 'INSUFFICIENT_EVIDENCE';
  if (facts.some((f) => f.truthStatus === 'CONFLICT')) return 'CONFLICT';
  const vals = [...new Set(facts.map((f) => f.object.value))];
  if (vals.length > 1) return 'CONFLICT';
  const v = vals[0];
  if (v === 'PASS' || v === 'TRUE') return 'PASS';
  if (v === 'FAIL' || v === 'FALSE') return 'FAIL';
  if (v === 'NOT_APPLICABLE') return 'NOT_APPLICABLE';
  if (v === 'NEEDS_APPROVAL') return 'NEEDS_APPROVAL';
  return 'INSUFFICIENT_EVIDENCE';
}
