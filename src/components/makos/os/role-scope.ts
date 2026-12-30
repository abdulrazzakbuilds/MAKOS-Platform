'use client';

/**
 * role-scope.ts - the OS-wide abstraction layer (v0.19).
 *
 * One principle: every operator sees only what their role needs. The
 * company runs one MAKOS deployment; the Main Admin sees the whole
 * machine, a Department Admin sees their department's working surface
 * and the intelligence that governs it, an employee sees the work
 * itself. This module is the single source the rail, the palette, the
 * overview and the gate all read from.
 *
 * The unified intelligence (Knowledge, Reasoning Core, Context, Data)
 * works as one base architecture behind every surface - but only the
 * administrators meet it as separate, governable modules. Everyone
 * else meets it as the answers they receive. The matrix is deliberately
 * conservative: it hides surfaces, and the policy engine still enforces
 * the real boundaries server-side. The abstraction is honest, not cosmetic.
 */

import * as React from 'react';
import { APPS } from './app-registry';
import { useOsStore, type AppId } from './os-store';

export type RoleTier =
  | 'owner'        // company owner - everything, transferable
  | 'admin'        // main administrator - sees and controls all admins
  | 'dept'         // department administrator / manager
  | 'leader'       // team leader
  | 'employee'     // the working surface only
  | 'agent'        // a delegated agent identity
  | 'suspended';   // lifecycle state - the boundary teaching moment

export interface PersonaInfo {
  id: string;
  fullName: string;
  title: string;
  roleKey: string;
  /** Organization email - the key that joins this person to their working
   *  seat in the company's operations (enterprise/persona-bridge.ts). */
  email?: string | null;
  departmentName?: string | null;
  status?: string;
}

/** Platform role → the operating tier (v0.17 role hierarchy). */
export function tierForPersona(p: PersonaInfo | null): RoleTier {
  if (!p) return 'admin'; // server default = company administrator
  if (p.status === 'suspended' || p.status === 'offboarded') return 'suspended';
  switch (p.roleKey) {
    case 'company_owner':
      return 'owner';
    case 'company_admin':
    case 'system_admin':
      return 'admin';
    case 'dept_admin':
    case 'dept_manager':
      return 'dept';
    case 'team_leader':
      return 'leader';
    case 'agent':
      return 'agent';
    default:
      return 'employee';
  }
}

const ALL: readonly AppId[] = APPS.map((a) => a.id);

/**
 * The surface matrix - what each tier of operator sees of MAKOS.
 * Order follows the registry (Direct → Work → Knowledge → System).
 */
export const ROLE_SURFACE_MATRIX: Record<RoleTier, readonly AppId[]> = {
  owner: ALL,
  admin: ALL,
  dept: [
    'command', // ask the system - everyone
    'work', // the department's assigned work and approvals
    'comms', // department channels - where the work coordinates
    'company', // the company view: workload, data, audit
    'hq', // the department's AI employees
    'missions', // delegate and track
    'assistants', // agent workforces
    'action', // generation decks
    'workflows', // department automations
    'skills', // tools the agents may use
    'knowledge', // grounded answers
    'reasoning', // the base architecture - facts, rules, the KEV model
    'context', // provenance behind answers
    'data', // department-governed connections
    'org', // own department structure & access
  ],
  leader: [
    'command',
    'work',
    'comms',
    'missions',
    'assistants',
    'action',
    'workflows',
    'knowledge',
  ],
  employee: [
    'command',
    'work', // the day: assigned tasks, approvals, open cases
    'comms', // the department channels the work runs through
    'knowledge', // grounded answers - the intelligence as one surface
    'missions',
    'assistants',
    'action',
  ],
  agent: ['command', 'knowledge'],
  suspended: ['command', 'knowledge'],
};

export interface TierMeta {
  label: string;
  short: string;
  caption: string;
  /** The one-line authority statement shown in the gate and the bar. */
  authority: string;
}

export const TIER_META: Record<RoleTier, TierMeta> = {
  owner: {
    label: 'Company Owner',
    short: 'Owner',
    caption: 'The final seat of authority - transfers ownership, sees everything.',
    authority: 'Sees and controls the entire system, including every administrator.',
  },
  admin: {
    label: 'Main Administrator',
    short: 'Admin',
    caption: 'Company and system administrators - the people who run MAKOS.',
    authority: 'Sees and controls all departments, all department admins, models and system health.',
  },
  dept: {
    label: 'Department Administrator',
    short: 'Dept Admin',
    caption: 'Heads of department - govern their department inside MAKOS.',
    authority: 'Governs one department: its people, policies, approvals and data products.',
  },
  leader: {
    label: 'Team Leader',
    short: 'Lead',
    caption: 'Team leads inside a department.',
    authority: 'Runs the team’s work - missions, agents and automations.',
  },
  employee: {
    label: 'Employee',
    short: 'Employee',
    caption: 'The working majority of the company.',
    authority: 'Works missions, asks the system, requests what the role needs - nothing more.',
  },
  agent: {
    label: 'Agent Identity',
    short: 'Agent',
    caption: 'A delegated AI worker acting for a person.',
    authority: 'Acts only inside an explicit, scoped delegation.',
  },
  suspended: {
    label: 'Suspended Account',
    short: 'Suspended',
    caption: 'A lifecycle state - employment ended, access withdrawn.',
    authority: 'The boundary holds: no business content until the account is reactivated.',
  },
};

/** Which apps does this tier see (registry order). */
export function appsForTier(tier: RoleTier) {
  const allow = ROLE_SURFACE_MATRIX[tier];
  return APPS.filter((a) => allow.includes(a.id));
}

/** React hook - the scoped surface world for the acting persona. */
export function useRoleScope() {
  const persona = useOsStore((s) => s.orgPersona);
  const tier = React.useMemo(() => tierForPersona(persona), [persona]);
  const apps = React.useMemo(() => appsForTier(tier), [tier]);
  const meta = TIER_META[tier];
  const canSee = React.useCallback((id: AppId) => ROLE_SURFACE_MATRIX[tier].includes(id), [tier]);
  return { persona, tier, apps, meta, canSee };
}

/** The three-seat demo narrative: the tiers a client cares about first. */
export const DEMO_TIERS: Array<{ tier: RoleTier; blurb: string }> = [
  { tier: 'admin', blurb: 'The Main Admin - sees and controls everything, including the Department Admins and the full intelligence architecture.' },
  { tier: 'dept', blurb: 'The Department Admin - governs their department: people, policies, approvals, data products and the reasoning that drives them.' },
  { tier: 'employee', blurb: 'The Employee - the working day only: assigned work, department channels, grounded answers. Everything else simply is not there.' },
];
