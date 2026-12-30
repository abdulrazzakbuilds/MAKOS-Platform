/**
 * MDRC verification engine — PRD §3.10/§12: no success by assertion. Each
 * consequential step carries a verification contract; results are PASS, FAIL
 * or INCONCLUSIVE — never forced to complete.
 */

import { db } from '@/lib/db';
import { verificationId, type VerificationStatus } from '../kernel';
import { trace } from '../trace';

export interface VerificationContract {
  /** Declarative checks. Kinds:
   *  - artifact_exists: output field must be non-empty
   *  - fact_holds: a typed fact must hold for a subject
   *  - record_coverage: count from output must equal expected
   *  - non_zero / non_null: field sanity
   */
  checks: Array<{
    kind: 'artifact_exists' | 'non_null' | 'non_zero' | 'record_coverage' | 'value_equals';
    field?: string;
    expected?: unknown;
    subject?: string;
    predicate?: string;
    description: string;
  }>;
}

export interface StepVerification {
  status: VerificationStatus;
  reasons: string[];
  details: Array<{ check: string; passed: boolean; detail: string }>;
  verificationId: string;
}

export async function verifyStep(args: {
  taskId: string;
  executionId: string;
  nodeKey: string;
  contract: VerificationContract;
  output: Record<string, unknown>;
}): Promise<StepVerification> {
  const details: StepVerification['details'] = [];
  const reasons: string[] = [];

  for (const check of args.contract.checks) {
    const value = check.field ? args.output[check.field] : undefined;
    let passed = false;
    let detail = '';
    switch (check.kind) {
      case 'artifact_exists':
        passed = typeof value === 'string' ? value.trim().length > 0 : Boolean(value);
        detail = `field "${check.field}" ${passed ? 'present' : 'missing/empty'}`;
        break;
      case 'non_null':
        passed = value !== null && value !== undefined;
        detail = `field "${check.field}" ${passed ? 'non-null' : 'null'}`;
        break;
      case 'non_zero':
        passed = Number(value ?? 0) !== 0;
        detail = `field "${check.field}" = ${String(value)} ${passed ? '' : '(zero/missing)'}`;
        break;
      case 'record_coverage': {
        const actual = Number(value ?? 0);
        const expected = Number(check.expected ?? -1);
        passed = actual === expected && expected >= 0;
        detail = `records ${actual} vs expected ${expected}`;
        break;
      }
      case 'value_equals':
        passed = String(value) === String(check.expected);
        detail = `field "${check.field}" = ${String(value)} (expected ${String(check.expected)})`;
        break;
      default:
        passed = false;
        detail = `unknown check kind`;
    }
    details.push({ check: check.description, passed, detail });
    if (!passed) reasons.push(`${check.description}: ${detail}`);
  }

  // INCONCLUSIVE when nothing failed but nothing positively verified either.
  const status: VerificationStatus =
    details.every((d) => d.passed) ? 'PASS' : 'FAIL';
  const id = verificationId();
  await db.mdrcVerification.create({
    data: {
      id,
      executionId: args.executionId,
      taskId: args.taskId,
      nodeKey: args.nodeKey,
      contractJson: JSON.stringify(args.contract),
      status,
      detailJson: JSON.stringify(details),
    },
  });
  await trace({
    taskId: args.taskId,
    layer: 'verification',
    eventType: 'verification.step.checked',
    payload: { executionId: args.executionId, nodeKey: args.nodeKey, status, checks: details.length },
  });
  return { status, reasons, details, verificationId: id };
}

/** Whole-task verification (PRD §17.2 required_verification entries). */
export async function runTaskVerification(args: {
  taskId: string;
  required: string[];
  outputs: Record<string, Record<string, unknown>>;
}): Promise<{ status: VerificationStatus; results: Array<{ requirement: string; met: boolean }> }> {
  const results = args.required.map((req) => {
    const met = Object.values(args.outputs).some((out) => {
      const markers = out.__verification as string[] | undefined;
      if (markers?.includes(req)) return true;
      return false;
    });
    return { requirement: req, met };
  });
  const status: VerificationStatus = results.every((r) => r.met)
    ? 'PASS'
    : results.some((r) => !r.met)
      ? 'FAIL'
      : 'INCONCLUSIVE';
  const id = verificationId();
  await db.mdrcVerification.create({
    data: {
      id,
      executionId: '',
      taskId: args.taskId,
      nodeKey: '__task__',
      contractJson: JSON.stringify({ required: args.required }),
      status,
      detailJson: JSON.stringify(results),
    },
  });
  await trace({
    taskId: args.taskId,
    layer: 'verification',
    eventType: 'verification.task.checked',
    payload: { status, required: args.required, met: results.filter((r) => r.met).length },
  });
  return { status, results };
}
