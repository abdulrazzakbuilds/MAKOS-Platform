/**
 * MDRC task intake + the core execution function.
 *
 * PRD §1.3: (Result, State', Trace) = MDRC(Task, KnowledgeSnapshot,
 * PolicySnapshot, CapabilitySnapshot, State)
 * PRD §10.1: intake normalizes a goal into a typed task spec; plans are
 * validated and authorized before any execution; completion only via
 * verification or an explicit terminal status.
 */

import { db } from '@/lib/db';
import {
  MdrcError,
  taskId as newTaskId,
  type AutonomyLevel,
  type TaskClass,
  type TaskStatus,
} from './kernel';
import { compileGoal, type GoalSpec, type CompiledPlan } from './planner/compile';
import { startExecution, resumeExecution, type ExecutionSnapshot } from './execution/runtime';
import { runTaskVerification } from './execution/verify';
import { trace } from './trace';
import { proposeMemory } from './bridges/memory';

export interface CreateTaskInput {
  title: string;
  domainKey: string;
  goalPredicate: string;
  goalArgs?: Record<string, string>;
  origin?: string;
  requestedBy?: string;
  constraints?: GoalSpec['constraints'];
  requiredVerification?: string[];
}

export interface MdrcTaskView {
  id: string;
  title: string;
  domainKey: string;
  goalPredicate: string;
  goalArgs: Record<string, string>;
  status: TaskStatus;
  taskClass: TaskClass;
  planId: string;
  constraints: Record<string, unknown>;
  result: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export async function createTask(input: CreateTaskInput): Promise<MdrcTaskView> {
  if (!input.title?.trim()) throw new MdrcError('VALIDATION_FAILED', 'task title required');
  if (!input.goalPredicate?.includes('.')) {
    throw new MdrcError('VALIDATION_FAILED', `goalPredicate "${input.goalPredicate}" must be class.predicate form`);
  }
  const id = newTaskId();
  const domain = await db.mdrcDomain.findFirst({ where: { key: input.domainKey, status: 'active' } });
  if (!domain) {
    throw new MdrcError('NOT_FOUND', `domain "${input.domainKey}" is not active - register it first`);
  }

  await db.mdrcTask.create({
    data: {
      id,
      workspaceId: domain.workspaceId,
      domainId: domain.id,
      title: input.title.trim(),
      goalPredicate: input.goalPredicate,
      goalArgsJson: JSON.stringify(input.goalArgs ?? {}),
      constraintsJson: JSON.stringify({
        autonomyLevel: input.constraints?.autonomyLevel ?? 'A2',
        dataResidency: input.constraints?.dataResidency ?? ['on_premise'],
        maxExternalCostMinor: input.constraints?.maxExternalCostMinor ?? 0,
        deadline: input.constraints?.deadline ?? null,
      }),
      origin: input.origin ?? 'WORKSPACE_UI',
      requestedBy: input.requestedBy ?? 'operator',
      requiredVerificationJson: JSON.stringify(input.requiredVerification ?? []),
      status: 'DRAFT',
    },
  });
  await trace({
    taskId: id,
    layer: 'intake',
    eventType: 'task.created',
    payload: {
      title: input.title,
      domainKey: input.domainKey,
      goalPredicate: input.goalPredicate,
      goalArgs: input.goalArgs ?? {},
    },
  });
  return getTaskView(id);
}

export async function getTaskView(id: string): Promise<MdrcTaskView> {
  const task = await db.mdrcTask.findUnique({ where: { id } });
  if (!task) throw new MdrcError('NOT_FOUND', `task ${id} not found`);
  const domain = await db.mdrcDomain.findUnique({ where: { id: task.domainId } });
  return {
    id: task.id,
    title: task.title,
    domainKey: domain?.key ?? '',
    goalPredicate: task.goalPredicate,
    goalArgs: JSON.parse(task.goalArgsJson) as Record<string, string>,
    status: task.status as TaskStatus,
    taskClass: task.taskClass as TaskClass,
    planId: task.planId,
    constraints: JSON.parse(task.constraintsJson) as Record<string, unknown>,
    result: JSON.parse(task.resultJson) as Record<string, unknown>,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}

/** Plan a task: compile the goal into a validated DAG (no execution). */
export async function planTask(id: string): Promise<CompiledPlan> {
  const task = await db.mdrcTask.findUnique({ where: { id } });
  if (!task) throw new MdrcError('NOT_FOUND', `task ${id} not found`);
  const domain = await db.mdrcDomain.findUnique({ where: { id: task.domainId } });
  if (!domain) throw new MdrcError('NOT_FOUND', 'task domain missing');

  const plan = await compileGoal(
    {
      domainKey: domain.key,
      goalPredicate: task.goalPredicate,
      goalArgs: JSON.parse(task.goalArgsJson) as Record<string, string>,
      origin: task.origin,
      requestedBy: task.requestedBy,
      constraints: JSON.parse(task.constraintsJson) as GoalSpec['constraints'],
      requiredVerification: JSON.parse(task.requiredVerificationJson) as string[],
    },
    id,
  ).catch(async (err) => {
    if (err instanceof MdrcError && err.code === 'NEEDS_DOMAIN_KNOWLEDGE') {
      await db.mdrcTask.update({ where: { id }, data: { status: 'NEEDS_DOMAIN_KNOWLEDGE' } });
      await trace({
        taskId: id,
        layer: 'planner',
        eventType: 'task.needs_domain_knowledge',
        payload: { goalPredicate: task.goalPredicate, missing: err.detail },
      });
    }
    throw err;
  });

  await db.mdrcTask.update({
    where: { id },
    data: {
      planId: plan.id,
      status: 'PLANNED',
      taskClass: 'KNOWN_PROCEDURE',
      knowledgeSnapshot: plan.snapshots.knowledge,
      policySnapshot: plan.snapshots.policy,
      capabilitySnapshot: plan.snapshots.capability,
    },
  });
  await trace({
    taskId: id,
    layer: 'planner',
    eventType: 'task.planned',
    payload: { planId: plan.id, nodes: plan.nodes.length },
  });
  return plan;
}

/** Approve a planned task (operator gate for A3/A4 work). */
export async function approveTask(id: string): Promise<MdrcTaskView> {
  const task = await db.mdrcTask.findUnique({ where: { id } });
  if (!task) throw new MdrcError('NOT_FOUND', `task ${id} not found`);
  if (!['PLANNED', 'AWAITING_APPROVAL', 'BLOCKED'].includes(task.status)) {
    throw new MdrcError('VALIDATION_FAILED', `task in status ${task.status} cannot be approved`);
  }
  await db.mdrcTask.update({ where: { id }, data: { status: 'RUNNING' } });
  await trace({ taskId: id, layer: 'policy', eventType: 'task.approved', payload: { by: 'operator' } });
  return getTaskView(id);
}

export async function cancelTask(id: string): Promise<MdrcTaskView> {
  await db.mdrcTask.update({ where: { id }, data: { status: 'CANCELLED' } });
  await trace({ taskId: id, layer: 'execution', eventType: 'task.cancelled', payload: {} });
  return getTaskView(id);
}

export interface RunTaskResult {
  task: MdrcTaskView;
  plan: CompiledPlan | null;
  execution: ExecutionSnapshot | null;
  verification: { status: string; results: Array<{ requirement: string; met: boolean }> } | null;
  memoryProposals: Array<{ proposalId: string; status: string }>;
}

/** Plan (if needed) + execute + verify - the full governed pipeline. */
export async function runTask(id: string, opts: { skipPlan?: boolean } = {}): Promise<RunTaskResult> {
  let task = await getTaskView(id);
  let plan: CompiledPlan | null = null;

  if (!opts.skipPlan || !task.planId) {
    plan = await planTask(id);
  }
  task = await getTaskView(id);

  const planRow = await db.mdrcPlan.findFirst({ where: { id: task.planId } });
  if (!planRow) throw new MdrcError('NOT_FOUND', `plan for task ${id} not found`);
  const nodes = JSON.parse(planRow.nodesJson) as CompiledPlan['nodes'];
  const edges = JSON.parse(planRow.edgesJson) as CompiledPlan['edges'];

  const constraints = task.constraints as { autonomyLevel?: AutonomyLevel };

  // Verification contracts per node (PRD §12.1 - every consequential step).
  const verificationContracts: Record<string, import('./execution/verify').VerificationContract> = {};
  for (const node of nodes) {
    if (node.capabilityKey === 'procurement.compile_audit_report') {
      verificationContracts[node.key] = {
        checks: [
          { kind: 'artifact_exists', field: 'artifactId', description: 'audit report artifact exists' },
          { kind: 'non_zero', field: 'violations', description: 'violation count computed' },
        ],
      };
    }
    if (node.capabilityKey === 'procurement.verify_audit_report') {
      verificationContracts[node.key] = {
        checks: [{ kind: 'value_equals', field: 'status', expected: 'PASS', description: 'report verification passed' }],
      };
    }
  }

  const execution = await startExecution({
    taskId: id,
    planId: planRow.id,
    nodes,
    edges,
    actor: 'operator',
    autonomyLevel: constraints.autonomyLevel ?? 'A2',
    workspaceId: (await db.mdrcTask.findUnique({ where: { id } }))?.workspaceId ?? '',
    verificationContracts,
  });

  // Whole-task verification (required_verification entries, PRD §17.2).
  let verification: RunTaskResult['verification'] = null;
  if (execution.status === 'SUCCEEDED') {
    const required = (
      await db.mdrcTask.findUnique({ where: { id } })
    )?.requiredVerificationJson;
    const requiredList = JSON.parse(required ?? '[]') as string[];
    verification = await runTaskVerification({ taskId: id, required: requiredList, outputs: execution.outputs });
  }

  const finalStatus: TaskStatus =
    execution.status === 'SUCCEEDED' && (verification?.status ?? 'PASS') === 'PASS'
      ? 'SUCCEEDED'
      : execution.status === 'INTERRUPTED'
        ? 'BLOCKED'
        : execution.status === 'CANCELLED'
          ? 'CANCELLED'
          : 'FAILED';

  // Memory proposal from a verified conclusion (approval-gated, PRD §31).
  const memoryProposals: RunTaskResult['memoryProposals'] = [];
  if (finalStatus === 'SUCCEEDED') {
    const summary = summarize(id, execution);
    memoryProposals.push(await proposeMemory({ taskId: id, content: summary, kind: 'decision' }));
  }

  await db.mdrcTask.update({
    where: { id },
    data: {
      status: finalStatus,
      resultJson: JSON.stringify({
        executionId: execution.executionId,
        status: execution.status,
        verification: verification?.status ?? null,
        stepsDone: execution.stepsDone,
        stepsTotal: execution.stepsTotal,
        lastError: execution.lastError,
      }),
    },
  });
  await trace({
    taskId: id,
    layer: 'execution',
    eventType: 'task.completed',
    payload: { finalStatus, verification: verification?.status ?? null },
  });

  return { task: await getTaskView(id), plan, execution, verification, memoryProposals };
}

function summarize(id: string, execution: ExecutionSnapshot): string {
  const outputs = execution.outputs;
  const compile = Object.values(outputs).find((o) => o && typeof o === 'object' && 'violations' in (o as object)) as
    | { passed?: number; violations?: number; title?: string }
    | undefined;
  return `MDRC task ${id} completed deterministically: ${compile?.title ?? 'audit'} - ${compile?.passed ?? 0} passed, ${compile?.violations ?? 0} violations, ${execution.stepsDone} steps verified.`;
}

/** Resume a blocked/interrupted task from its checkpoint. */
export async function resumeTaskPipeline(id: string): Promise<RunTaskResult> {
  const resumed = await resumeExecution(id);
  if (!resumed) throw new MdrcError('NOT_FOUND', `no interrupted execution for task ${id}`);
  const task = await getTaskView(id);
  const finalStatus: TaskStatus = resumed.status === 'SUCCEEDED' ? 'SUCCEEDED' : resumed.status === 'INTERRUPTED' ? 'BLOCKED' : 'FAILED';
  await db.mdrcTask.update({
    where: { id },
    data: {
      status: finalStatus,
      resultJson: JSON.stringify({
        executionId: resumed.executionId,
        status: resumed.status,
        stepsDone: resumed.stepsDone,
        stepsTotal: resumed.stepsTotal,
        resumed: true,
      }),
    },
  });
  return { task: await getTaskView(id), plan: null, execution: resumed, verification: null, memoryProposals: [] };
}

export { resumeExecution };
