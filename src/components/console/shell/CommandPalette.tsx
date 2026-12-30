'use client';

/**
 * Command palette - jump to any workspace or fire a mission.
 * ⌘K / Ctrl+K opens. Type to filter views, or press Enter on the
 * "Ask the agent" row to hand the query to the Agent console.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CornerDownLeft, Sparkles } from 'lucide-react';
import { ALL_VIEWS, useConsole } from '../store';
import { cn } from '@/lib/utils';

export function CommandPalette() {
  const open = useConsole((s) => s.paletteOpen);
  const setOpen = useConsole((s) => s.setPaletteOpen);
  const setView = useConsole((s) => s.setView);
  const setAgentHandoff = useConsole((s) => s.setAgentHandoff);

  const [q, setQ] = React.useState('');
  const [cursor, setCursor] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  React.useEffect(() => {
    if (open) {
      setQ('');
      setCursor(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const query = q.trim().toLowerCase();
  const views = ALL_VIEWS.filter(
    (v) =>
      !query ||
      v.label.toLowerCase().includes(query) ||
      v.hint.toLowerCase().includes(query)
  );
  const askAgent = query.length > 0;

  const rows = React.useMemo(
    () =>
      askAgent
        ? [
            { kind: 'ask' as const, label: `Ask the agent - “${q.trim()}”` },
            ...views.map((v) => ({ kind: 'view' as const, view: v, label: v.label, hint: v.hint })),
          ]
        : views.map((v) => ({ kind: 'view' as const, view: v, label: v.label, hint: v.hint })),
    [askAgent, q, views]
  );

  const run = React.useCallback(
    (idx: number) => {
      const row = rows[idx];
      if (!row) return;
      if (row.kind === 'ask') {
        setAgentHandoff({ message: q.trim() });
        setView('agent');
      } else {
        setView(row.view.id);
      }
      setOpen(false);
    },
    [rows, q, setAgentHandoff, setView, setOpen]
  );

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          className="fixed inset-0 z-50 flex items-start justify-center bg-stone-950/35 px-4 pt-[14vh] backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.99 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            className="panel w-full max-w-[540px] overflow-hidden shadow-xl"
            role="dialog"
            aria-label="Command palette"
          >
            <div className="flex items-center gap-2.5 border-b border-border px-3.5">
              <Sparkles className="h-4 w-4 shrink-0 text-primary" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setCursor(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setCursor((c) => Math.min(c + 1, rows.length - 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setCursor((c) => Math.max(c - 1, 0));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    run(cursor);
                  }
                }}
                placeholder="Search workspaces or ask anything…"
                className="h-12 w-full bg-transparent text-[14px] text-foreground outline-none placeholder:text-muted-foreground/70"
                aria-label="Command input"
              />
              <span className="kbd shrink-0">esc</span>
            </div>
            <ul className="console-scroll max-h-[46vh] overflow-y-auto p-1.5">
              {rows.length === 0 && (
                <li className="px-3 py-6 text-center text-[12.5px] text-muted-foreground">
                  No workspace matches “{q.trim()}” - press Enter to ask the agent.
                </li>
              )}
              {rows.map((row, i) => {
                const active = i === cursor;
                const Icon = row.kind === 'view' ? row.view.icon : Sparkles;
                return (
                  <li key={row.kind === 'ask' ? 'ask' : row.view.id}>
                    <button
                      onMouseEnter={() => setCursor(i)}
                      onClick={() => run(i)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors',
                        active ? 'bg-accent text-accent-foreground' : 'text-foreground'
                      )}
                    >
                      <Icon
                        className={cn('h-4 w-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')}
                      />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                        {row.label}
                      </span>
                      {row.kind === 'view' && (
                        <span className="shrink-0 truncate text-[11.5px] text-muted-foreground">
                          {row.hint}
                        </span>
                      )}
                      {active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
