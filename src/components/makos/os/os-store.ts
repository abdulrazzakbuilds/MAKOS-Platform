'use client';

/**
 * os-store.ts — the MAKOS shell state.
 *
 * The agent deck owns one focused surface at a time (`active === null`
 * is the Overview — the start page of the system). No windows, no dock:
 * the work is the focus, the deck is the frame.
 *
 * Also owns cross-surface hand-offs: an ask from the Overview or the
 * palette, a persona from Agents, a memory recall insert into chat.
 */

import { create } from 'zustand';
import type { PersonaInfo } from './role-scope';

export type AppId =
  | 'command'
  | 'work'
  | 'comms'
  | 'hq'
  | 'missions'
  | 'data'
  | 'knowledge'
  | 'reasoning'
  | 'context'
  | 'action'
  | 'workflows'
  | 'skills'
  | 'assistants'
  | 'company'
  | 'runtime'
  | 'system'
  | 'org'
  | 'roles';

export interface Viewport {
  w: number;
  h: number;
}

/** Deck themes: bright = Daylight (default, business-legible), dark = Deep Space. */
export type DeckTheme = 'dark' | 'bright';

export interface OsStore {
  /* ── shell ──────────────────────────────────────────────── */
  mode: 'desktop' | 'mobile';
  viewport: Viewport;
  setMode: (mode: 'desktop' | 'mobile') => void;
  setViewport: (vp: Viewport) => void;

  /* ── the focused surface (null = Overview) ──────────────── */
  active: AppId | null;
  openApp: (appId: AppId) => void;
  goHome: () => void;

  /* ── cross-surface hand-offs (cleared on consume) ───────── */
  pendingAsk: string | null;
  setPendingAsk: (ask: string | null) => void;
  pendingPersonaId: string | null;
  setPendingPersona: (id: string | null) => void;
  pendingInsert: string | null;
  setPendingInsert: (text: string | null) => void;

  /* ── theme studio (v0.9): deck theme + custom accent ────── */
  deckTheme: DeckTheme;
  setDeckTheme: (theme: DeckTheme) => void;
  accentColor: string; // the operator's custom accent (hex)
  setAccentColor: (hex: string) => void;

  /* ── Role Experience (v0.16): the globally acting persona.
     Every governance surface (Organization, Role Experience) reads and
     writes this one id — switch hats once, act everywhere as that
     person. Empty string = server default (company admin). */
  orgActingId: string;
  setOrgActingId: (id: string) => void;

  /* ── Gateway architecture (v0.17): the acting persona record and
         demo mode. The gateway sets demoMode when the operator enters
     the pre-provisioned company; the persona gate and the bar chip
     switch orgActingId + orgPersona together so the whole shell
     re-scopes (see role-scope.ts — the OS-wide abstraction). */
  orgPersona: PersonaInfo | null;
  setOrgPersona: (p: PersonaInfo | null) => void;
  demoMode: boolean;
  setDemoMode: (on: boolean) => void;
  /** Persona gate dismissed (the operator walked in as someone). */
  gateDone: boolean;
  setGateDone: (done: boolean) => void;
}

/** Apply theme + accent to the DOM (idempotent, client-side only).
 *  v0.14: the <html> element always carries the data-makos-theme
 *  attribute AND a matching .dark class, so the console token set
 *  (--foreground, --card, shadcn components…) flips in lockstep
 *  with the deck tokens. This was the root cause of dark-on-dark
 *  text: the deck canvas was near-black while --foreground stayed ink. */
export function applyDeckChrome(theme: DeckTheme, accent: string) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'bright') {
    root.setAttribute('data-makos-theme', 'bright');
    root.classList.remove('dark');
  } else {
    root.setAttribute('data-makos-theme', 'dark');
    root.classList.add('dark');
  }
  if (/^#[0-9a-fA-F]{6}$/.test(accent)) {
    root.style.setProperty('--mk-accent-user', accent);
  }
}

export const useOsStore = create<OsStore>((set) => ({
  mode: 'desktop',
  viewport: { w: 1440, h: 900 },
  setMode: (mode) => set({ mode }),
  setViewport: (viewport) => set({ viewport }),

  active: null,
  openApp: (appId) => set({ active: appId }),
  goHome: () => set({ active: null }),

  pendingAsk: null,
  setPendingAsk: (pendingAsk) => set({ pendingAsk }),
  pendingPersonaId: null,
  setPendingPersona: (pendingPersonaId) => set({ pendingPersonaId }),
  pendingInsert: null,
  setPendingInsert: (pendingInsert) => set({ pendingInsert }),

  deckTheme: 'bright',
  setDeckTheme: (deckTheme) => {
    set({ deckTheme });
    try {
      localStorage.setItem('makos.deckTheme', deckTheme);
      applyDeckChrome(deckTheme, useOsStore.getState().accentColor);
    } catch {
      /* private mode */
    }
  },
  accentColor: '#5eead4',
  setAccentColor: (accentColor) => {
    set({ accentColor });
    try {
      localStorage.setItem('makos.deckAccent', accentColor);
      applyDeckChrome(useOsStore.getState().deckTheme, accentColor);
    } catch {
      /* private mode */
    }
  },

  orgActingId: '',
  setOrgActingId: (orgActingId) => {
    set({ orgActingId });
    try {
      localStorage.setItem('makos.orgActing', orgActingId);
    } catch {
      /* private mode */
    }
  },

  orgPersona: null,
  setOrgPersona: (orgPersona) => {
    set({ orgPersona });
    try {
      localStorage.setItem('makos.orgPersona', orgPersona ? JSON.stringify(orgPersona) : '');
    } catch {
      /* private mode */
    }
  },
  demoMode: false,
  setDemoMode: (demoMode) => {
    set({ demoMode });
    try {
      localStorage.setItem('makos.demoMode', demoMode ? '1' : '0');
    } catch {
      /* private mode */
    }
  },
  gateDone: false,
  setGateDone: (gateDone) => {
    set({ gateDone });
    try {
      if (gateDone) localStorage.setItem('makos.gateDone', '1');
      else localStorage.removeItem('makos.gateDone');
    } catch {
      /* private mode */
    }
  },
}));

/** Restore gateway state (demo mode, gate, persona) — called once on
 *  shell mount, before the first paint of the deck. */
export function restoreGatewayState(): {
  demoMode: boolean;
  gateDone: boolean;
  orgActingId: string;
  orgPersona: PersonaInfo | null;
} {
  let demoMode = false;
  let gateDone = false;
  let orgActingId = '';
  let orgPersona: PersonaInfo | null = null;
  try {
    demoMode = localStorage.getItem('makos.demoMode') === '1';
    gateDone = localStorage.getItem('makos.gateDone') === '1';
    orgActingId = localStorage.getItem('makos.orgActing') || '';
    const raw = localStorage.getItem('makos.orgPersona');
    if (raw) orgPersona = JSON.parse(raw) as PersonaInfo;
  } catch {
    /* private mode */
  }
  return { demoMode, gateDone, orgActingId, orgPersona };
}
