'use client';

// ═══════════════════════════════════════════════════════════════════════════
// command-palette.tsx — ⌘K quick switcher.
// Jump between plane views, start actions, and trigger slash commands.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  MessageSquareText, Database, BookOpenText, Rocket, Workflow,
  Sparkles, Activity, Search, CornerDownLeft,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { makos } from '@/lib/makos-client';
import { useRoleScope } from './os/role-scope';
import type { AppId } from './os/os-store';

export interface PaletteAction {
  id: string;
  label: string;
  hint: string;
  glyph: string;
  plane: string;
  perform: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  onNavigate,
  onAsk,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (view: string) => void;
  /** Ask a pre-filled question in the Command Center */
  onAsk: (message: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  /* v0.17 — the abstraction applies to the palette too: a persona is
     only offered the surfaces their role is entitled to. */
  const { canSee } = useRoleScope();

  const actions = useMemo<PaletteAction[]>(() => {
    const navAll: Array<PaletteAction & { view: AppId }> = [
      { view: 'command', id: 'nav-command', label: 'Go to Command Center', hint: 'ask anything, run everything', glyph: '◉', plane: 'core', perform: () => onNavigate('command') },
      { view: 'hq', id: 'nav-hq', label: 'Go to AI HQ', hint: 'your company of AI employees', glyph: '⬡', plane: 'core', perform: () => onNavigate('hq') },
      { view: 'missions', id: 'nav-missions', label: 'Go to Missions', hint: 'objectives and progress', glyph: '◎', plane: 'core', perform: () => onNavigate('missions') },
      { view: 'assistants', id: 'nav-assistants', label: 'Go to Agents', hint: 'your AI workforce', glyph: '⊕', plane: 'core', perform: () => onNavigate('assistants') },
      { view: 'action', id: 'nav-action', label: 'Go to Actions', hint: 'files · sandbox · generation', glyph: '▲', plane: 'mars', perform: () => onNavigate('action') },
      { view: 'workflows', id: 'nav-workflows', label: 'Go to Workflows', hint: 'automations and pipelines', glyph: '✧', plane: 'mercury', perform: () => onNavigate('workflows') },
      { view: 'skills', id: 'nav-skills', label: 'Go to Skills', hint: 'capabilities agents use', glyph: '⚡', plane: 'core', perform: () => onNavigate('skills') },
      { view: 'knowledge', id: 'nav-knowledge', label: 'Go to Knowledge', hint: 'documents · grounded answers', glyph: '◈', plane: 'venus', perform: () => onNavigate('knowledge') },
      { view: 'data', id: 'nav-data', label: 'Go to Data Studio', hint: 'SQL · analytics', glyph: '◇', plane: 'mercury', perform: () => onNavigate('data') },
      { view: 'runtime', id: 'nav-runtime', label: 'Go to Models', hint: 'AI models and hosting', glyph: '⬢', plane: 'core', perform: () => onNavigate('runtime') },
      { view: 'system', id: 'nav-system', label: 'Go to System', hint: 'health · usage · governance', glyph: '✺', plane: 'core', perform: () => onNavigate('system') },
    ];
    const nav = navAll.filter((a) => canSee(a.view));
    const quick: PaletteAction[] = [
      {
        id: 'ask-revenue',
        label: 'Ask: monthly revenue trends',
        hint: 'live answer from your data',
        glyph: '◇',
        plane: 'mercury',
        perform: () => { onNavigate('command'); onAsk('/sql What is the monthly revenue trend across 2024 and 2025?'); },
      },
      {
        id: 'ask-docs',
        label: 'Ask: summarize knowledge base',
        hint: 'grounded in your documents',
        glyph: '◈',
        plane: 'venus',
        perform: () => { onNavigate('command'); onAsk('/summarize'); },
      },
      {
        id: 'ask-site',
        label: 'Generate: product landing page',
        hint: 'website generation',
        glyph: '▲',
        plane: 'mars',
        perform: () => { onNavigate('command'); onAsk('/site A landing page for MAKOS, the agent operating system — hero, features, the four clusters, footer'); },
      },
      {
        id: 'ask-files',
        label: 'List workspace files',
        hint: 'files the agents manage',
        glyph: '▲',
        plane: 'mars',
        perform: () => { onNavigate('command'); onAsk('/files'); },
      },
    ];
    return [...nav, ...quick];
  }, [onNavigate, onAsk, canSee]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.hint.toLowerCase().includes(q) ||
        a.plane.includes(q)
    );
  }, [actions, query]);

  // Reset on open
  useEffect(() => {
    if (open) {
      const t = setTimeout(() => {
        setQuery('');
        setIndex(0);
        inputRef.current?.focus();
      }, 0);
      return () => clearTimeout(t);
    }
  }, [open]);

  useEffect(() => {
    const t = setTimeout(() => setIndex(0), 0);
    return () => clearTimeout(t);
  }, [query]);

  // Global keybinding (registered by parent, but Escape handled here)
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onOpenChange(false);
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      }
      if (e.key === 'Enter' && filtered[index]) {
        e.preventDefault();
        filtered[index].perform();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, filtered, index, onOpenChange]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-[7000] flex items-start justify-center bg-black/60 px-4 pt-[15vh] backdrop-blur-sm"
          onClick={() => onOpenChange(false)}
        >
          <motion.div
            initial={{ opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-border/70 bg-[var(--mk-raised)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-border/60 px-4 py-3">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Jump to a plane or quick action…"
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
              <kbd className="rounded border border-border/60 px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                ESC
              </kbd>
            </div>
            <div className="makos-scroll max-h-80 overflow-y-auto p-1.5">
              {filtered.length === 0 && (
                <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                  No matching actions
                </div>
              )}
              {filtered.map((action, i) => (
                <button
                  key={action.id}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                    i === index ? 'bg-accent/70' : 'hover:bg-accent/40'
                  )}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => {
                    action.perform();
                    onOpenChange(false);
                  }}
                >
                  <span
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-sm',
                      action.plane === 'mercury' && 'border-plane-mercury/30 text-plane-mercury',
                      action.plane === 'venus' && 'border-plane-venus/30 text-plane-venus',
                      action.plane === 'mars' && 'border-plane-mars/30 text-plane-mars',
                      action.plane === 'core' && 'border-plane-core/30 text-plane-core'
                    )}
                  >
                    {action.glyph}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">{action.label}</span>
                    <span className="block truncate text-[10px] text-muted-foreground">{action.hint}</span>
                  </span>
                  {i === index && (
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-border/60 px-4 py-2 text-[9px] text-muted-foreground">
              <span>MAKOS quick switcher</span>
              <span className="font-mono">↑↓ navigate · ↵ select</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The palette icon set re-exported for the trigger button. */
export const PaletteIcons = {
  MessageSquareText, Database, BookOpenText, Rocket, Workflow, Sparkles, Activity,
};
