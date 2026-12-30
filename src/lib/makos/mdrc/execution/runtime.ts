/**
 * MDRC durable execution runtime - PRD §11/§12: step scheduling with
 * checkpoints, idempotency keys (task+node+attempt), restart-safe resume,
 * retries with bounded attempts, verification after each consequential step.
 */

import { db } from '@/lib/db';
import {
  MdrcError,
  checkpointId,
  execId,
  stepId,
  type AutonomyLevel,
  type ExecutionStatus,
  type StepStatus,
} from '../kernel';
import { getCapability, invokeCapability } from '../capabilities/registry';
import { topoOrder, type PlanEdge, type PlanNode } from '../planner/validate';
import { verifyStep, type VerificationContract } from './verify';
import { classifyFailure, recoverStep } from './recovery';
import { trace } from '../trace';

export interface StartExecutionInput {
  taskId: string;
  planId: string;
  nodes: PlanNode[];
  edges: PlanEdge[];
  actor: string;
  autonomyLevel: AutonomyLevel;
  workspaceId: string;
  verificationContracts?: Record<string, VerificationContract>;
  maxStepRetries?: number;
}

export interface ExecutionSnapshot {
  executionId: string;
  status: ExecutionStatus;
  stepsDone: number;
  stepsTotal: number;
  currentNodeKey: string;
  outputs: Record<string, Record<string, unknown>>;
  lastError: string;
}

/** Persist a checkpoint after every step (PRD §21.1: restart never erases progress). */
async function saveCheckpoint(executionId: string, stepNumber: number, state: Record<string, unknown>): Promise<void> {
  await db.mdrcCheckpoint.create({
    data: {
      id: checkpointId(),
      executionId,
      stepNumber,
      stateJson: JSON.stringify(state),
    },
  });
}

/** Create (or resume) an execution for a validated plan. */
export async function startExecution(input: StartExecutionInput): Promise<ExecutionSnapshot> {
  const existing = await db.mdrcExecution.findFirst({
    where: { taskId: input.taskId, status: { in: ['PENDING', 'RUNNING', 'INTERRUPTED'] } },
    orderBy: { startedAt: 'desc' },
  });
  const executionId = existing?.id ?? execId();
  if (!existing) {
    await db.mdrcExecution.create({
      data: {
        id: executionId,
        taskId: input.taskId,
        planId: input.planId,
        status: 'PENDING',
        stepsTotal: input.nodes.length,
      },
    });
  }
  const resumeCount = existing?.resumeCount ?? 0;
  if (existing) {
    await db.mdrcExecution.update({
      where: { id: executionId },
      data: { status: 'RUNNING', resumeCount: resumeCount + (existing.status === 'INTERRUPTED' ? 1 : 0) },
    });
  } else {
    await db.mdrcExecution.update({ where: { id: executionId }, data: { status: 'RUNNING', startedAt: new Date() } });
  }

  const order = topoOrder(input.nodes, input.edges);
  const nodeByKey = new Map(input.nodes.map((n) => [n.key, n]));
  const outputs: Record<string, Record<string, unknown>> = {};

  await trace({
    taskId: input.taskId,
    layer: 'execution',
    eventType: 'execution.started',
    payload: { executionId, planId: input.planId, steps: order.length, resumed: Boolean(existing) },
  });

  let stepNumber = 0;
  let lastError = '';

  for (let idx = 0; idx < order.length; ) {
    const nodeKey = order[idx];
    const node = nodeByKey.get(nodeKey);
    if (!node) {
      idx += 1;
      continue;
    }
    stepNumber += 1;

    const idempotencyKey = `${input.taskId}|${nodeKey}|${input.planId}`;
    // Resume semantics: an idempotent step already SUCCEEDED is skipped (no duplicate side effects).
    const prior = await db.mdrcExecutionStep.findFirst({ where: { idempotencyKey } });
    if (prior?.status === 'SUCCEEDED') {
      outputs[nodeKey] = JSON.parse(prior.outputJson) as Record<string, unknown>;
      await db.mdrcExecution.update({
        where: { id: executionId },
        data: { stepsDone: stepNumber, currentNodeKey: nodeKey },
      });
      idx += 1;
      continue;
    }

    const stepRecordId = prior?.id ?? stepId();
    const attempt = (prior?.attempt ?? 0) + 1;
    if (!prior) {
      await db.mdrcExecutionStep.create({
        data: {
          id: stepRecordId,
          executionId,
          nodeKey,
          capabilityId: node.capabilityKey,
          status: 'RUNNING',
          attempt,
          inputJson: JSON.stringify({ ...node.inputs, __outputs: pruneOutputs(outputs) }),
          idempotencyKey,
          startedAt: new Date(),
        },
      });
    } else {
      await db.mdrcExecutionStep.update({
        where: { id: stepRecordId },
        data: { status: 'RUNNING', attempt, startedAt: new Date(), error: '' },
      });
    }

    const mergedInputs: Record<string, unknown> = { ...node.inputs };
    // Pass upstream outputs by node key so capabilities can consume them.
    mergedInputs.__upstream = pruneOutputs(outputs);

    let result: Record<string, unknown>;
    try {
      const invocation = await invokeCapability({
        key: node.capabilityKey,
        input: mergedInputs,
        ctx: { taskId: input.taskId, actor: input.actor, autonomyLevel: input.autonomyLevel, workspaceId: input.workspaceId },
        idempotencyKey,
      });
      result = invocation.output;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failure = classifyFailure(err);
      await db.mdrcExecutionStep.update({
        where: { id: stepRecordId },
        data: { status: 'FAILED', error: message, finishedAt: new Date() },
      });
      lastError = message;
      await trace({
        taskId: input.taskId,
        layer: 'execution',
        eventType: 'execution.step.failed',
        payload: { executionId, nodeKey, capability: node.capabilityKey, failure, message },
      });
      const decision = recoverStep({
        nodeKey,
        failure,
        attempt,
        maxRetries: input.maxStepRetries ?? 2,
        failurePolicy: {},
      });
      await trace({
        taskId: input.taskId,
        layer: 'recovery',
        eventType: 'recovery.decided',
        payload: { executionId, nodeKey, action: decision.action, reason: decision.reason },
      });
      if (decision.action === 'RETRY' && attempt <= (input.maxStepRetries ?? 2)) {
        // Bounded retry: re-enter this node without advancing the cursor.
        stepNumber -= 1;
        continue;
      }
      if (decision.action === 'BLOCK') {
        await db.mdrcExecution.update({
          where: { id: executionId },
          data: { status: 'INTERRUPTED', lastError: message, currentNodeKey: nodeKey, stepsDone: stepNumber - 1 },
        });
        await saveCheckpoint(executionId, stepNumber, { outputs, blockedAt: nodeKey });
        return snapshot(executionId, 'INTERRUPTED', stepNumber - 1, input.nodes.length, nodeKey, outputs, message);
      }
      await db.mdrcExecution.update({
        where: { id: executionId },
        data: { status: 'FAILED', lastError: message, finishedAt: new Date(), stepsDone: stepNumber - 1 },
      });
      return snapshot(executionId, 'FAILED', stepNumber - 1, input.nodes.length, nodeKey, outputs, message);
    }

    // Verification after every consequential step (PRD §12.1: no success by assertion).
    const contract = input.verificationContracts?.[nodeKey];
    if (contract) {
      const verification = await verifyStep({
        taskId: input.taskId,
        executionId,
        nodeKey,
        contract,
        output: result,
      });
      await db.mdrcExecutionStep.update({
        where: { id: stepRecordId },
        data: { verified: verification.status },
      });
      if (verification.status === 'FAIL') {
        lastError = `verification failed at ${nodeKey}: ${verification.reasons.join('; ')}`;
        await db.mdrcExecutionStep.update({
          where: { id: stepRecordId },
          data: { status: 'FAILED', error: lastError, finishedAt: new Date() },
        });
        await db.mdrcExecution.update({
          where: { id: executionId },
          data: { status: 'FAILED', lastError, finishedAt: new Date(), stepsDone: stepNumber - 1 },
        });
        return snapshot(executionId, 'FAILED', stepNumber - 1, input.nodes.length, nodeKey, outputs, lastError);
      }
    }

    outputs[nodeKey] = result;
    await db.mdrcExecutionStep.update({
      where: { id: stepRecordId },
      data: { status: 'SUCCEEDED', outputJson: JSON.stringify(result), finishedAt: new Date() },
    });
    await db.mdrcExecution.update({
      where: { id: executionId },
      data: { stepsDone: stepNumber, currentNodeKey: nodeKey },
    });
    await saveCheckpoint(executionId, stepNumber, { outputs, lastNode: nodeKey });
    idx += 1; // advance to the next node in topological order
  }

  await db.mdrcExecution.update({
    where: { id: executionId },
    data: { status: 'SUCCEEDED', finishedAt: new Date(), lastError: '' },
  });
  await trace({
    taskId: input.taskId,
    layer: 'execution',
    eventType: 'execution.completed',
    payload: { executionId, steps: stepNumber },
  });
  return snapshot(executionId, 'SUCCEEDED', stepNumber, input.nodes.length, '', outputs, '');
}

function pruneOutputs(outputs: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const pruned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(outputs)) {
    pruned[k] = v && typeof v === 'object' ? { ...v } : v;
    // Cap payload size per upstream output to keep step inputs bounded.
    const json = JSON.stringify(pruned[k]);
    if (json.length > 20000) pruned[k] = { truncated: true, summary: Object.keys(v ?? {}) };
  }
  return pruned;
}

async function snapshot(
  executionId: string,
  status: ExecutionStatus,
  stepsDone: number,
  stepsTotal: number,
  currentNodeKey: string,
  outputs: Record<string, Record<string, unknown>>,
  lastError: string,
): Promise<ExecutionSnapshot> {
  return { executionId, status, stepsDone, stepsTotal, currentNodeKey, outputs, lastError };
}

/** Mark a running execution interrupted (called on shutdown/cancel paths). */
export async function interruptExecution(taskId: string, reason: string): Promise<void> {
  const exec = await db.mdrcExecution.findFirst({
    where: { taskId, status: 'RUNNING' },
    orderBy: { startedAt: 'desc' },
  });
  if (!exec) return;
  await db.mdrcExecution.update({
    where: { id: exec.id },
    data: { status: 'INTERRUPTED', lastError: reason },
  });
  await trace({ taskId, layer: 'recovery', eventType: 'execution.interrupted', payload: { executionId: exec.id, reason } });
}

/** Resume an interrupted execution from its last checkpoint. */
export async function resumeExecution(taskId: string): Promise<ExecutionSnapshot | null> {
  const exec = await db.mdrcExecution.findFirst({
    where: { taskId, status: 'INTERRUPTED' },
    orderBy: { startedAt: 'desc' },
  });
  if (!exec) return null;
  const plan = await db.mdrcPlan.findFirst({ where: { id: exec.planId } });
  if (!plan) throw new MdrcError('NOT_FOUND', `plan ${exec.planId} for resume not found`);
  const nodes = JSON.parse(plan.nodesJson) as PlanNode[];
  const edges = JSON.parse(plan.edgesJson) as PlanEdge[];
  await trace({
    taskId,
    layer: 'recovery',
    eventType: 'execution.resumed',
    payload: { executionId: exec.id, fromStep: exec.stepsDone },
  });
  // startExecution finds the INTERRUPTED record and resumes from checkpoints
  // (already-succeeded idempotent steps are skipped).
  return startExecution({
    taskId,
    planId: exec.planId,
    nodes,
    edges,
    actor: 'operator',
    autonomyLevel: 'A2',
    workspaceId: (await db.mdrcTask.findUnique({ where: { id: taskId } }))?.workspaceId ?? '',
  });
}
