/**
 * MDRC backward chainer — goal prover with depth bounds, proof tree and a
 * missing-evidence list. PRD §7.6: proves targets TRUE/FALSE/UNKNOWN/CONFLICT,
 * triggers no side effects, uses read-only fact resolution.
 */

import { queryFacts } from '../facts';
import { loadActiveRules, agendaSort } from './schema';
import { evaluateGroup, type ConditionEval } from './ast';
import { dbWorkingMemory, type WorkingMemory } from './engine';
import { loadOntologySnapshot } from '../ontology';
import { inferenceRunId } from '../kernel';
import { db } from '@/lib/db';
import { trace } from '../trace';

export type ProofStatus = 'TRUE' | 'FALSE' | 'UNKNOWN' | 'CONFLICT';

export interface ProofNode {
  goal: string; // predicate
  subject: string;
  status: ProofStatus;
  via: 'FACT' | 'RULE' | 'UNPROVABLE';
  factIds: string[];
  ruleId?: string;
  explanation?: string;
  children: ProofNode[];
  antecedents?: ConditionEval[];
}

export interface BackwardResult {
  runId: string;
  target: { predicate: string; subject: string };
  status: ProofStatus;
  proof: ProofNode;
  missing: Array<{ predicate: string; subject: string }>;
  rulesConsidered: string[];
  depth: number;
  durationMs: number;
}

/**
 * Prove `predicate` for `subject`. Strategy:
 *  1. Direct fact lookup → TRUE / CONFLICT.
 *  2. Rules that derive the predicate, in agenda order → prove antecedents
 *     recursively (depth-limited, memoized against cycles).
 *  3. Missing subgoals accumulate into `missing` (drives evidence acquisition).
 */
export async function proveGoal(opts: {
  domainKey: string;
  subject: string;
  predicate: string; // class.predicate
  /** Optional target value: proves `predicate = value` (PRD §7.6 example). */
  value?: string;
  maxDepth?: number;
  taskId?: string;
  wm?: WorkingMemory;
}): Promise<BackwardResult> {
  const t0 = Date.now();
  const runId = inferenceRunId();
  const maxDepth = opts.maxDepth ?? 16;
  const rules = (await loadActiveRules(opts.domainKey)).sort(agendaSort);
  const onto = await loadOntologySnapshot(opts.domainKey);
  const wm = opts.wm ?? dbWorkingMemory(onto);
  const missing = new Map<string, { predicate: string; subject: string }>();
  const considered = new Set<string>();
  const memo = new Map<string, ProofStatus>();

  const valueToMatch = opts.value;
  const prove = async (predicate: string, subject: string, depth: number, path: Set<string>): Promise<ProofNode> => {
    const key = `${subject}|${predicate}`;
    const node: ProofNode = { goal: predicate, subject, status: 'UNKNOWN', via: 'UNPROVABLE', factIds: [], children: [] };

    if (depth > maxDepth || path.has(key)) {
      missing.set(key, { predicate, subject });
      return node;
    }
    if (memo.has(key)) {
      node.status = memo.get(key) as ProofStatus;
      node.via = 'FACT';
      return node;
    }
    path.add(key);

    // 1. Direct evidence in the fact store.
    const facts = await queryFacts({ domainKey: opts.domainKey, subject, predicate, limit: 10 });
    if (facts.length > 0) {
      const conflicts = facts.filter((f) => f.truthStatus === 'CONFLICT');
      if (conflicts.length > 0) {
        node.status = 'CONFLICT';
        node.via = 'FACT';
        node.factIds = facts.map((f) => f.id);
        path.delete(key);
        return node;
      }
      if (valueToMatch !== undefined) {
        const matching = facts.filter((f) => f.object.value === valueToMatch);
        if (matching.length > 0) {
          node.status = 'TRUE';
          node.via = 'FACT';
          node.factIds = matching.map((f) => f.id);
          path.delete(key);
          return node;
        }
        // Live claims exist but none carry the target value → refuted.
        node.status = 'FALSE';
        node.via = 'FACT';
        node.factIds = facts.map((f) => f.id);
        path.delete(key);
        return node;
      }
      node.status = 'TRUE';
      node.via = 'FACT';
      node.factIds = facts.map((f) => f.id);
      path.delete(key);
      return node;
    }

    // 2. Try rules that derive this predicate (matching the target value, if any).
    //    ALL candidate rules are tried — a single inapplicable rule never
    //    refutes the goal (another rule may derive it).
    const [cls] = predicate.split('.');
    let sawCandidate = false;
    for (const rule of rules) {
      const derives =
        rule.then?.derive?.filter(
          (d) => d.predicate === predicate && (valueToMatch === undefined || String(d.value) === valueToMatch),
        ) ?? [];
      if (derives.length === 0) continue;
      sawCandidate = true;
      // The rule's frame must bind the class role to our subject (predicate
      // class part is lowercase; ontology class keys are case-sensitive).
      const roleForClass = Object.entries(rule.roles ?? {}).find(
        ([, rc]) => rc.toLowerCase() === cls.toLowerCase(),
      )?.[0];
      if (!roleForClass) continue;
      considered.add(`${rule.id}@${rule.version}`);

      const frame: Record<string, string> = { [roleForClass]: subject };
      // Bind join roles (single level — matches forward-chainer frames).
      for (const binding of rule.bindings ?? []) {
        const [throughRole, ...rest] = binding.through.split('.');
        if (frame[throughRole]) {
          const res = await wm.resolve(opts.domainKey, frame[throughRole], `${throughRole}.${rest.join('.')}`);
          if (res) frame[binding.role] = res.value;
        }
      }
      const resolver = async (role: string, pred: string) => {
        const subj = frame[role];
        if (!subj) return null;
        return wm.resolve(opts.domainKey, subj, `${role}.${pred}`);
      };
      const { status, evals } = await evaluateGroup(rule.when, frame, resolver);
      if (status === 'TRUE') {
        const sub: ProofNode[] = [];
        // Prove each antecedent that had a live fact (proof tree children).
        for (const e of evals) {
          if (e.detail.resolved?.factIds?.length) {
            sub.push({
              goal: 'fact' in e.detail.condition ? e.detail.condition.fact : '?',
              subject: e.detail.resolved.subject,
              status: e.status === 'TRUE' ? 'TRUE' : e.status,
              via: 'FACT',
              factIds: e.detail.resolved.factIds,
              children: [],
            });
          } else if (e.status === 'UNKNOWN' && 'condition' in e.detail && 'fact' in e.detail.condition) {
            const factRef: string = e.detail.condition.fact;
            missing.set(factRef, {
              predicate: factRef.split('.').slice(1).join('.'),
              subject,
            });
          }
        }
        node.status = 'TRUE';
        node.via = 'RULE';
        node.ruleId = `${rule.id}@${rule.version}`;
        node.explanation = rule.explanation;
        node.children = sub;
        node.antecedents = evals;
        path.delete(key);
        return node;
      }
      if (status === 'FALSE') {
        // This rule is definitively inapplicable — record and keep trying
        // other candidate rules before concluding.
        node.ruleId = `${rule.id}@${rule.version}`;
        node.antecedents = evals;
        continue;
      }
      // UNKNOWN from this rule — record missing subgoals, keep trying other rules.
      for (const e of evals) {
        if (e.status === 'UNKNOWN' && 'condition' in e.detail && 'fact' in e.detail.condition) {
          const cond = e.detail.condition as { fact: string };
          const [cRole, ...cRest] = cond.fact.split('.');
          const cSubject = frame[cRole] ?? subject;
          missing.set(`${cSubject}|${cRest.join('.')}`, { predicate: cRest.join('.'), subject: cSubject });
        }
      }
    }

    path.delete(key);
    if (node.status === 'UNKNOWN' && sawCandidate) {
      // Every candidate rule was definitively inapplicable.
      node.status = 'FALSE';
      node.via = 'RULE';
    } else if (node.status === 'UNKNOWN' && !missing.has(key)) {
      missing.set(key, { predicate, subject });
    }
    return node;
  };

  const proof = await prove(opts.predicate, opts.subject, 0, new Set());
  const result: BackwardResult = {
    runId,
    target: { predicate: opts.predicate, subject: opts.subject },
    status: proof.status,
    proof,
    missing: [...missing.values()],
    rulesConsidered: [...considered],
    depth: maxDepth,
    durationMs: Date.now() - t0,
  };

  await db.mdrcInferenceRun.create({
    data: {
      id: runId,
      domainId: onto.domainId,
      mode: 'backward',
      targetJson: JSON.stringify(result.target),
      snapshotVersion: onto.knowledgeVersion,
      resultJson: JSON.stringify({ status: result.status, missing: result.missing.length }),
      durationMs: result.durationMs,
    },
  });
  await trace({
    taskId: opts.taskId,
    layer: 'expert',
    eventType: 'inference.backward.completed',
    payload: {
      runId,
      target: result.target,
      status: result.status,
      missing: result.missing.length,
      rulesConsidered: result.rulesConsidered.length,
      durationMs: result.durationMs,
    },
  });
  return result;
}
