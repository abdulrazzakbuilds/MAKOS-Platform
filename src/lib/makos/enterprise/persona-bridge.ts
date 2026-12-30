// ═══════════════════════════════════════════════════════════════════════════
// persona-bridge.ts — one company, one seat (v0.19 unification).
//
// The organization core owns the people (identity, roles, departments); the
// enterprise workload engine owns the casework (capabilities, bands, tasks).
// This bridge joins them: a person in the organization maps to exactly one
// working seat in the company's operations — or to none, when their job has
// no casework routed through it. The operator switches seats ONCE, at the
// system bar, and every surface follows: My Work, Communication, the case
// workspace, the approvals. There is no second persona station anywhere.
// ═══════════════════════════════════════════════════════════════════════════

import { PERSONAS, personaByCode, type PersonaSpec } from './types';

/** The organization email → the company seat carrying the workload. */
export const SEAT_BRIDGE: Record<string, string> = {
  'admin@marz.makos': 'DEMO-EMP-011', // Layla Rahal — Main Administrator
  'sami.ops@marz.makos': 'DEMO-EMP-013', // Sami Baraka — System Administrator
  'omar.haddad@marz.makos': 'DEMO-EMP-002', // Omar Haddad — Head of Procurement
  'priya.nair@marz.makos': 'DEMO-EMP-001', // Priya Nair — Procurement Analyst
  'sofia.reyes@marz.makos': 'DEMO-EMP-003', // Sofia Reyes — AP Analyst
  'daniel.okafor@marz.makos': 'DEMO-EMP-004', // Daniel Okafor — Finance Approver
  'hannah.vos@marz.makos': 'DEMO-EMP-005', // Hannah Vos — Receiving Coordinator
  'lars.bakker@marz.makos': 'DEMO-EMP-006', // Lars Bakker — Warehouse Lead
  'amara.diallo@marz.makos': 'DEMO-EMP-007', // Amara Diallo — Supplier Analyst
  'elena.petrova@marz.makos': 'DEMO-EMP-008', // Elena Petrova — Compliance Reviewer
  'james.whitfield@marz.makos': 'DEMO-EMP-009', // James Whitfield — Compliance Approver
  'ravi.menon@marz.makos': 'DEMO-EMP-010', // Ravi Menon — Operations Director
};

export interface SeatInfo {
  /** The enterprise demoCode acting in the company workload. */
  demoCode: string;
  /** Display identity of the seat. */
  persona: PersonaSpec;
}

/** Resolve the working seat for an acting organization persona.
 *  Returns null when this person's role carries no casework — a real
 *  company has people outside the procurement workflow, and the surface
 *  should say so plainly rather than pretending. */
export function seatForPersona(p: {
  email?: string | null;
  fullName?: string | null;
  status?: string | null;
} | null): SeatInfo | null {
  if (!p || p.status === 'suspended' || p.status === 'offboarded') return null;
  if (p.email) {
    const code = SEAT_BRIDGE[p.email.toLowerCase()];
    if (code) {
      const persona = personaByCode(code);
      if (persona) return { demoCode: code, persona };
    }
  }
  return null;
}

/** The company's working people, in seat order — for pickers that need the
 *  workload-side view of the organization. */
export const WORKING_SEATS: PersonaSpec[] = PERSONAS.filter(
  (p) => p.role !== 'facilitator' && SEAT_BRIDGE[Object.keys(SEAT_BRIDGE).find((k) => SEAT_BRIDGE[k] === p.demoCode) ?? ''] !== undefined,
);
