/**
 * Mission state machine — the governed lifecycle control.
 *
 * draft → qualified → authorisation_pending → contracted → planned →
 * approval_pending → scheduled → running → verification → acceptance_pending →
 * completed   (+ failed / cancelled / rejected side-states)
 *
 * Every transition is validated against the allowed-edge table and applied
 * with optimistic compare-and-swap on stateVersion (mirrors the vertical-
 * slice reference Store.transition contract).
 */
import { db } from '@/lib/db';

export const MISSION_STATES = [
  'draft',
  'qualified',
  'authorisation_pending',
  'contracted',
  'planned',
  'approval_pending',
  'scheduled',
  'running',
  'verification',
  'acceptance_pending',
  'completed',
  'failed',
  'cancelled',
  'rejected',
] as const;

export type MissionState = (typeof MISSION_STATES)[number];

export const MISSION_TRANSITIONS: Record<MissionState, MissionState[]> = {
  draft: ['qualified', 'cancelled'],
  qualified: ['authorisation_pending', 'cancelled'],
  authorisation_pending: ['contracted', 'rejected', 'cancelled'],
  contracted: ['planned', 'cancelled'],
  planned: ['approval_pending', 'cancelled'],
  approval_pending: ['scheduled', 'rejected', 'cancelled'],
  scheduled: ['running', 'cancelled'],
  running: ['verification', 'failed', 'cancelled'],
  verification: ['acceptance_pending', 'failed', 'cancelled'],
  acceptance_pending: ['completed', 'rejected', 'failed'],
  completed: [],
  failed: [],
  cancelled: [],
  rejected: [],
};

export function canTransition(from: string, to: string): boolean {
  const edges = MISSION_TRANSITIONS[from as MissionState];
  return !!edges && (edges as string[]).includes(to);
}

export class StateTransitionError extends Error {
  constructor(public from: string, public to: string) {
    super(`illegal mission transition ${from} → ${to}`);
  }
}

export interface MissionRow {
  id: string;
  state: string;
  stateVersion: number;
}

/** Apply a guarded state transition with optimistic CAS on stateVersion. */
export async function transition(
  missionId: string,
  to: MissionState,
  opts: { patch?: Record<string, unknown> } = {}
): Promise<MissionRow> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await db.makosMission.findUnique({
      where: { id: missionId },
      select: { id: true, state: true, stateVersion: true },
    });
    if (!current) throw new Error(`mission ${missionId} not found`);
    if (current.state === to) return current as MissionRow;
    if (!canTransition(current.state, to)) throw new StateTransitionError(current.state, to);
    const updated = await db.makosMission
      .update({
        where: { id: missionId, stateVersion: current.stateVersion },
        data: { state: to, stateVersion: { increment: 1 }, ...opts.patch },
      })
      .catch(() => null);
    if (updated) {
      return { id: updated.id, state: updated.state, stateVersion: updated.stateVersion };
    }
    // CAS race — retry with fresh state.
  }
  throw new Error(`state transition for mission ${missionId} lost too many races`);
}

/** Human-readable phase for UI: groups the 14 states into 6 product phases. */
export function phaseOf(state: string): string {
  switch (state) {
    case 'draft':
    case 'qualified':
    case 'authorisation_pending':
    case 'contracted':
      return 'CONTRACT';
    case 'planned':
    case 'approval_pending':
    case 'scheduled':
      return 'PLAN & APPROVAL';
    case 'running':
    case 'verification':
      return 'EXECUTE & VERIFY';
    case 'acceptance_pending':
    case 'completed':
      return 'ACCEPTANCE';
    case 'failed':
      return 'FAILED';
    case 'rejected':
      return 'REJECTED';
    case 'cancelled':
      return 'CANCELLED';
    default:
      return state.toUpperCase();
  }
}
