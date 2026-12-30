'use client';

// ═══════════════════════════════════════════════════════════════════════════
// makos-app.tsx — the MAKOS agent deck.
//
// Not a computer desktop — an operating surface for AI and humans
// working end to end:
//   · one focused surface at a time; the Overview when none
//   · a top system bar: identity, context, Ask HUMAIN, quick switch
//   · a command rail: surfaces grouped the way work moves
//     (Direct, Work, Knowledge, System)
//   · a live system line at the bottom: honest status, always on
//   · ⌘K palette, number keys and ? shortcuts — same engines
//
// Every capability stays one tap away: chat, data, knowledge, agents,
// actions, workflows, skills, missions, models, system.
// ═══════════════════════════════════════════════════════════════════════════

import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { makos } from '@/lib/makos-client';
import { CommandPalette } from './command-palette';
import { ShortcutsModal } from './shortcuts-modal';
import { Starfield } from './Starfield';
import { CommandCenter } from './command-center';
import { HqView } from './hq/hq-view';
import { WorkSurface } from './enterprise/work-surface';
import { CommsSurface } from './enterprise/comms-surface';
import { CompanyDesk } from './enterprise/company-desk';
import { DataStudio } from './data-studio';
import { KnowledgeBase } from './knowledge-base';
import { ReasoningCoreView } from './reasoning-core';
import { ContextEnginePanel } from './context-engine';
import { OrganizationView } from './organization';
import { RoleExperienceView } from './role-experience';
import { ActionDeck } from './action-deck';
import { WorkflowLab } from './workflow-lab';
import { SkillForge } from './skill-forge';
import { AssistantAtelier } from './assistant-atelier';
import { SystemObservatory } from './system-observatory';
import { MissionsView } from './MissionsView';
import { RuntimeView } from './RuntimeView';
import { SystemBar } from './shell/SystemBar';
import { SystemLine } from './shell/SystemLine';
import { CommandRail } from './shell/CommandRail';
import { MobileStrip } from './shell/MobileStrip';
import { HomeDeck } from './shell/HomeDeck';
import { APPS, APP_BY_ID } from './os/app-registry';
import { useOsStore, applyDeckChrome, restoreGatewayState, type AppId } from './os/os-store';
import { useRoleScope } from './os/role-scope';
import { PersonaGate } from './gateway/persona-gate';
import type { KernelHealth } from './os/types';

export type MakosView = AppId;

export function MakosApp() {
  const [health, setHealth] = React.useState<KernelHealth | null>(null);
  const [healthError, setHealthError] = React.useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);

  const mode = useOsStore((s) => s.mode);
  const active = useOsStore((s) => s.active);
  const openApp = useOsStore((s) => s.openApp);
  const setMode = useOsStore((s) => s.setMode);
  const setViewport = useOsStore((s) => s.setViewport);
  const goHome = useOsStore((s) => s.goHome);

  /* ── gateway state (v0.17): demo mode, gate, acting persona ── */
  const [gateOpen, setGateOpen] = React.useState(false);

  /* ── role scope (v0.17): the OS-wide abstraction layer ────── */
  const { canSee } = useRoleScope();

  /* ── shell tracks its own geometry ─────────────────────────── */
  React.useEffect(() => {
    const apply = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      setMode(window.innerWidth < 768 ? 'mobile' : 'desktop');
    };
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [setMode, setViewport]);

  /* ── theme studio: restore persisted deck theme + accent ─── */
  React.useEffect(() => {
    try {
      const savedTheme = localStorage.getItem('makos.deckTheme');
      const savedAccent = localStorage.getItem('makos.deckAccent');
      if (savedTheme === 'bright' || savedTheme === 'dark') {
        useOsStore.setState({ deckTheme: savedTheme });
      }
      if (savedAccent && /^#[0-9a-fA-F]{6}$/.test(savedAccent)) {
        useOsStore.setState({ accentColor: savedAccent });
      }
      const restored = restoreGatewayState();
      useOsStore.setState({
        orgActingId: restored.orgActingId,
        orgPersona: restored.orgPersona,
        demoMode: restored.demoMode,
        gateDone: restored.gateDone,
      });
      /* v0.18 — the demo always enters through a seat: a stale session
         without an acting persona re-opens the gate. No seat, no console. */
      setGateOpen(restored.demoMode && (!restored.gateDone || !restored.orgPersona));
      applyDeckChrome(useOsStore.getState().deckTheme, useOsStore.getState().accentColor);
    } catch {
      /* private mode */
    }
  }, []);

  /* ── kernel telemetry (quiet polling) ─────────────────────── */
  const refreshHealth = React.useCallback(async () => {
    try {
      const data = await makos.health();
      setHealth(data);
      setHealthError(null);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Kernel unreachable');
    }
  }, []);

  React.useEffect(() => {
    const t = setTimeout(() => void refreshHealth(), 0);
    const timer = setInterval(() => void refreshHealth(), 20_000);
    return () => {
      clearTimeout(t);
      clearInterval(timer);
    };
  }, [refreshHealth]);

  const allHealthy =
    !!health && health.planes.every((p) => p.healthy && !p.circuitOpen) && !healthError;

  /* ── role boundary: if the acting persona loses the right to
      a surface, the deck falls back to the Overview. The scope
      IS the abstraction — nothing hidden ever stays reachable. */
  React.useEffect(() => {
    if (active && !canSee(active)) goHome();
  }, [active, canSee, goHome]);

  /* ── system-wide keyboard ──────────────────────────────────── */
  React.useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (inField || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      /* number keys follow the registry order — the same order the rail
       * hints show — but only inside the acting persona's scope */
      const idx = /^[0-9]$/.test(e.key) ? (e.key === '0' ? 9 : Number(e.key) - 1) : -1;
      const hit = idx >= 0 ? APPS[idx] : undefined;
      if (hit && canSee(hit.id)) {
        e.preventDefault();
        openApp(hit.id);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [openApp, canSee]);

  /* ── surface router (with cross-surface hand-offs) ─────────── */
  const pendingAsk = useOsStore((s) => s.pendingAsk);
  const setPendingAsk = useOsStore((s) => s.setPendingAsk);
  const pendingPersonaId = useOsStore((s) => s.pendingPersonaId);
  const setPendingPersona = useOsStore((s) => s.setPendingPersona);
  const pendingInsert = useOsStore((s) => s.pendingInsert);
  const setPendingInsert = useOsStore((s) => s.setPendingInsert);

  /** Navigate safely — unknown ids (legacy links) fall back to the Overview.
   *  v0.17: navigation respects the role scope — a persona cannot be
   *  routed into a surface outside its abstraction. */
  const navigate = React.useCallback(
    (view: string) => {
      const id = APPS.find((a) => a.id === view)?.id;
      if (id && canSee(id)) openApp(id);
    },
    [openApp, canSee]
  );

  const renderApp = React.useCallback(
    (appId: AppId): React.ReactNode => {
      switch (appId) {
        case 'command':
          return (
            <CommandCenter
              onNavigate={navigate}
              pendingAsk={pendingAsk}
              onPendingAskConsumed={() => setPendingAsk(null)}
              pendingPersonaId={pendingPersonaId}
              onPendingPersonaConsumed={() => setPendingPersona(null)}
              pendingInsert={pendingInsert}
              onPendingInsertConsumed={() => setPendingInsert(null)}
            />
          );
        case 'work':
          return <WorkSurface />;
        case 'comms':
          return <CommsSurface />;
        case 'company':
          return <CompanyDesk />;
        case 'hq':
          return <HqView />;
        case 'data':
          return <DataStudio />;
        case 'knowledge':
          return <KnowledgeBase />;
        case 'reasoning':
          return <ReasoningCoreView />;
        case 'context':
          return <ContextEnginePanel />;
        case 'org':
          return <OrganizationView />;
        case 'roles':
          return <RoleExperienceView />;
        case 'action':
          return <ActionDeck />;
        case 'workflows':
          return <WorkflowLab />;
        case 'skills':
          return <SkillForge />;
        case 'assistants':
          return (
            <AssistantAtelier
              onChatWithPersona={(id) => {
                setPendingPersona(id);
                openApp('command');
              }}
            />
          );
        case 'missions':
          return <MissionsView />;
        case 'runtime':
          return <RuntimeView />;
        case 'system':
          return (
            <SystemObservatory
              health={health}
              onRefreshHealth={refreshHealth}
              onRecallMemory={(content, plane, entryType) => {
                const trimmed =
                  content.length > 1200 ? `${content.slice(0, 1200)}…` : content;
                setPendingInsert(
                  `Recall this ${plane}-plane memory (${entryType}) and tell me what you make of it:\n\n"""\n${trimmed}\n"""`
                );
                openApp('command');
              }}
            />
          );
        default:
          return null;
      }
    },
    [
      navigate,
      openApp,
      health,
      refreshHealth,
      pendingAsk,
      setPendingAsk,
      pendingPersonaId,
      setPendingPersona,
      pendingInsert,
      setPendingInsert,
    ]
  );

  const meta = active && canSee(active) ? APP_BY_ID[active] : null;

  return (
    <div className="makos-deck relative flex h-dvh w-full flex-col overflow-hidden bg-[var(--mk-void)] text-zinc-100">
      {/* ── deep-space ambience ────────────────────────────────
          Strongest on the Overview (the identity moment), a whisper
          on working surfaces so content stays perfectly legible. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 z-0">
        <div className="mk-ambience absolute inset-0" />
        {active === null && <Starfield className="makos-starfield opacity-[0.4]" />}
        <div
          className={cn(
            'makos-grid absolute inset-0 transition-opacity duration-700',
            active === null ? 'opacity-25' : 'opacity-[0.1]'
          )}
        />
      </div>

      {/* ── the deck: system bar · rail · surface · system line ── */}
      <SystemBar
        health={health}
        healthError={healthError}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <div className="relative z-10 flex min-h-0 flex-1">
        {mode === 'desktop' && <CommandRail degraded={!allHealthy} />}

        <main className="min-w-0 flex-1" aria-label={meta ? meta.name : 'Overview'}>
          {mode === 'mobile' && <MobileStrip />}

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={active ?? 'overview'}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              className="h-full"
            >
              {active && meta ? (
                <div
                  className={cn(
                    'makos-scroll h-full overflow-y-auto',
                    mode === 'mobile' && 'pb-8'
                  )}
                >
                  <div className={cn('mx-auto h-full w-full', meta.contentMax)}>
                    {renderApp(active)}
                  </div>
                </div>
              ) : (
                <HomeDeck health={health} onOpenPalette={() => setPaletteOpen(true)} />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {mode === 'desktop' && <SystemLine health={health} healthError={healthError} />}

      {/* ── system overlays ───────────────────────────────────── */}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onNavigate={navigate}
        onAsk={(message) => {
          useOsStore.getState().setPendingAsk(message);
          openApp('command');
        }}
      />
      <ShortcutsModal open={shortcutsOpen} onOpenChange={setShortcutsOpen} />

      {/* ── the demo gate (v0.17): pick a seat before the deck ── */}
      {gateOpen && <PersonaGate onDone={() => setGateOpen(false)} />}
    </div>
  );
}
