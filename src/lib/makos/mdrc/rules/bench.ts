/**
 * MDRC rule test bench — PRD §7.9 / §6.11: rules run regression fixtures before
 * activation. Each fixture asserts a working-memory scenario and expected
 * verdicts; publishing a rule requires its bench to pass.
 */

import type { CompiledRule, RuleDefinition } from './schema';
import { compileRule } from './schema';
import { runForwardChain, type InferenceResult } from './engine';
import { seedFixture, clearFixture, dropTestDomain, ensureTestDomain } from './bench-store';

export interface BenchFixture {
  name: string;
  /** Facts to seed the scratch working memory (role-less: full subject URIs). */
  facts: Array<{
    subject: string;
    predicate: string; // class.predicate
    value: string;
    datatype?: 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'enum';
  }>;
  /** Expected derivations: subject + predicate + value the rules must produce. */
  expect: Array<{
    subject: string;
    predicate: string;
    value: string;
  }>;
  /** Expected gaps: subject + predicate the rules must report as missing. */
  expectMissing?: Array<{ subject: string; predicate: string }>;
}

export interface BenchResult {
  fixture: string;
  passed: boolean;
  firedRules: number;
  failures: Array<{ kind: 'MISSING_DERIVATION' | 'UNEXPECTED' | 'MISSING_GAP'; detail: string }>;
}

/** Run fixtures against rules in a scratch domain copy (isolated, no side effects). */
export async function runBench(
  domainKey: string,
  rules: Array<RuleDefinition | CompiledRule>,
  fixtures: BenchFixture[],
): Promise<{ passed: boolean; results: BenchResult[]; durationMs: number }> {
  const t0 = Date.now();
  const compiled = rules.map((r) => ('compiledAt' in r ? (r as CompiledRule) : compileRule({ ...r, domainKey })));
  const scratchDomain = await ensureTestDomain(domainKey, compiled);
  const results: BenchResult[] = [];

  for (const fixture of fixtures) {
    await seedFixture(scratchDomain, fixture.facts);
    const run: InferenceResult = await runForwardChain({
      domainKey: scratchDomain.key,
      maxPasses: 4,
      persistDerivations: false,
    });
    const failures: BenchResult['failures'] = [];

    for (const exp of fixture.expect) {
      const hit = run.activations.some(
        (a) =>
          a.status === 'FIRED' &&
          a.rule.then.derive.some(
            (d) =>
              d.predicate === exp.predicate &&
              a.frame.bindings[Object.keys(a.rule.roles)[0]] === exp.subject &&
              String(d.value) === exp.value,
          ),
      );
      if (!hit) {
        failures.push({
          kind: 'MISSING_DERIVATION',
          detail: `${exp.subject} ${exp.predicate} = ${exp.value} was not derived`,
        });
      }
    }
    if (fixture.expectMissing) {
      for (const gap of fixture.expectMissing) {
        const found = run.gaps.some((g) => g.subject === gap.subject && g.missing.some((m) => m.endsWith(gap.predicate)));
        if (!found) {
          failures.push({
            kind: 'MISSING_GAP',
            detail: `${gap.subject} ${gap.predicate} was not reported missing`,
          });
        }
      }
    }
    results.push({
      fixture: fixture.name,
      passed: failures.length === 0,
      firedRules: run.firedRules,
      failures,
    });
    await clearFixture(scratchDomain, fixture.facts);
  }

  await dropTestDomain(scratchDomain.key);
  return { passed: results.every((r) => r.passed), results, durationMs: Date.now() - t0 };
}
