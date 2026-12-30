'use client';

// ═══════════════════════════════════════════════════════════════════════════
// shortcuts-modal.tsx — Global keyboard shortcut help overlay (?).
// The power-user layer: palette, view switching, chat controls.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Keyboard, X } from 'lucide-react';
import { cn } from '@/lib/utils';

const GROUPS: Array<{
  title: string;
  plane: string;
  items: Array<{ keys: string[]; label: string; hint?: string }>;
}> = [
  {
    title: 'Global',
    plane: 'core',
    items: [
      { keys: ['⌘', 'K'], label: 'Command palette', hint: 'fuzzy search — views + quick actions' },
      { keys: ['?'], label: 'This shortcut sheet', hint: 'shift + / anywhere outside a field' },
      { keys: ['Esc'], label: 'Close overlays', hint: 'palette · modal · sidebar' },
      { keys: ['1', '…', '0'], label: 'Jump to surface', hint: '1 Command → 0 System' },
    ],
  },
  {
    title: 'Command Center',
    plane: 'mercury',
    items: [
      { keys: ['Enter'], label: 'Send message', hint: 'streams the routed answer' },
      { keys: ['Shift', 'Enter'], label: 'New line' },
      { keys: ['/'], label: 'Slash commands', hint: '10 forced routes — /sql /rag /doc /site…' },
      { keys: ['↑', '↓'], label: 'Navigate command menu', hint: 'then Tab or Enter to complete' },
      { keys: ['Alt', '↑', '↓'], label: 'Cycle persona', hint: 'Unified Core → ◇ → ◈ → ▲ ring, applies next message' },
    ],
  },
  {
    title: 'Knowledge Base',
    plane: 'venus',
    items: [
      { keys: ['Enter'], label: 'Run retrieval', hint: 'hybrid cosine + BM25 with RRF fusion' },
    ],
  },
  {
    title: 'Workflow Lab',
    plane: 'venus',
    items: [
      { keys: ['drag'], label: 'Move a node', hint: 'in Edit DAG mode' },
      { keys: ['click'], label: 'Select node · connect edges', hint: 'Connect tool then click source → target' },
      { keys: ['Save'], label: 'Persist the DAG', hint: 'version bumps on every save' },
    ],
  },
];

export function ShortcutsModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onOpenChange]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[7000] flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-sm"
          onClick={() => onOpenChange(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
        >
          <motion.div
            initial={{ opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-border/70 bg-[var(--mk-raised)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-border/60 px-5 py-3.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-plane-core/30 bg-plane-core/10">
                <Keyboard className="h-3.5 w-3.5 text-plane-core" />
              </span>
              <div className="leading-tight">
                <div className="text-sm font-semibold">Keyboard shortcuts</div>
                <div className="text-[10px] text-muted-foreground">The MAKOS power-user layer</div>
              </div>
              <button
                className="ml-auto rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                onClick={() => onOpenChange(false)}
                aria-label="Close shortcuts"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="makos-scroll max-h-[60vh] space-y-4 overflow-y-auto px-5 py-4">
              {GROUPS.map((group) => (
                <div key={group.title}>
                  <div className="mb-2 flex items-center gap-2">
                    <span
                      className={cn(
                        'text-[10px] font-semibold uppercase tracking-[0.18em]',
                        group.plane === 'core' && 'text-plane-core',
                        group.plane === 'mercury' && 'text-plane-mercury',
                        group.plane === 'venus' && 'text-plane-venus',
                        group.plane === 'mars' && 'text-plane-mars'
                      )}
                    >
                      {group.title}
                    </span>
                    <span className="h-px flex-1 bg-border/60" />
                  </div>
                  <div className="space-y-1">
                    {group.items.map((item) => (
                      <div key={item.label} className="flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent/30">
                        <span className="flex shrink-0 items-center gap-1">
                          {item.keys.slice(0, 6).map((key, i) => (
                            <kbd
                              key={i}
                              className="min-w-[1.6rem] rounded-md border border-border/70 bg-[var(--mk-overlay)] px-1.5 py-1 text-center font-mono text-[10px] text-foreground shadow-[inset_0_-1px_0_var(--mk-ink-soft)]"
                            >
                              {key}
                            </kbd>
                          ))}
                          {item.keys.length > 6 && (
                            <kbd className="rounded-md border border-border/70 bg-[var(--mk-overlay)] px-1.5 py-1 font-mono text-[10px] text-muted-foreground">
                              …
                            </kbd>
                          )}
                        </span>
                        <span className="text-xs text-foreground">{item.label}</span>
                        {item.hint && (
                          <span className="ml-auto hidden max-w-[55%] text-right text-[10px] leading-tight text-muted-foreground sm:block">
                            {item.hint}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t border-border/60 px-5 py-2.5 text-[10px] text-muted-foreground">
              One organism · four planes · <span className="makos-gradient-text font-semibold">MAKOS</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
