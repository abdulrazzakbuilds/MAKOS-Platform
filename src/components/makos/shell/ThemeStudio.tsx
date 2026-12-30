'use client';

/**
 * ThemeStudio.tsx — the deck's appearance studio (v0.9).
 *
 * Two deck builds — Deep Space (the dark default) and Daylight (the
 * bright build) — plus the custom accent lever: preset swatches or any
 * hex the operator wants. Every choice applies instantly across the
 * whole surface via the runtime theme tokens, and persists.
 */

import * as React from 'react';
import { Palette, Sun, Moon, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOsStore, type DeckTheme } from '../os/os-store';

const ACCENT_PRESETS: Array<{ name: string; hex: string }> = [
  { name: 'Aurora Mint', hex: '#5eead4' },
  { name: 'Kernel Teal', hex: '#2dd4bf' },
  { name: 'Signal Amber', hex: '#fbbf24' },
  { name: 'Nova Rose', hex: '#fb7185' },
  { name: 'Vector Violet', hex: '#a78bfa' },
  { name: 'Ion Sky', hex: '#38bdf8' },
  { name: 'Photon Emerald', hex: '#34d399' },
  { name: 'Flare Tangerine', hex: '#fb923c' },
];

const THEME_MODES: Array<{ id: DeckTheme; name: string; note: string }> = [
  { id: 'bright', name: 'Daylight', note: 'Bright & readable — the recommended build for daily work' },
  { id: 'dark', name: 'Deep Space', note: 'Calm dark deck — for focused night shifts' },
];

export function ThemeStudio() {
  const [open, setOpen] = React.useState(false);
  const deckTheme = useOsStore((s) => s.deckTheme);
  const setDeckTheme = useOsStore((s) => s.setDeckTheme);
  const accentColor = useOsStore((s) => s.accentColor);
  const setAccentColor = useOsStore((s) => s.setAccentColor);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal-300/50'
        )}
        aria-label="Theme studio — deck theme and accent color"
        title="Theme studio — deck theme and accent color"
      >
        <Palette className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          className={cn(
            'absolute right-0 top-9 z-50 w-[300px] rounded-xl border border-white/10',
            'bg-[var(--mk-panel)] p-3 shadow-2xl shadow-black/40 backdrop-blur-xl'
          )}
          role="dialog"
          aria-label="Theme studio"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
              Deck theme
            </span>
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: 'var(--mk-accent)' }}
              aria-hidden
            />
          </div>

          {/* mode cards */}
          <div className="grid grid-cols-2 gap-1.5">
            {THEME_MODES.map((m) => {
              const selected = deckTheme === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDeckTheme(m.id)}
                  className={cn(
                    'group flex flex-col gap-1.5 rounded-lg border p-2 text-left transition-colors',
                    selected
                      ? 'border-transparent'
                      : 'border-white/[0.07] bg-white/[0.02] hover:border-white/[0.15]'
                  )}
                  style={
                    selected
                      ? {
                          background:
                            'color-mix(in oklab, var(--mk-accent) 12%, transparent)',
                          borderColor: 'color-mix(in oklab, var(--mk-accent) 45%, transparent)',
                        }
                      : undefined
                  }
                  aria-pressed={selected}
                >
                  <span className="flex items-center gap-1.5">
                    {m.id === 'dark' ? (
                      <Moon className="h-3 w-3 text-zinc-400" />
                    ) : (
                      <Sun className="h-3 w-3 text-zinc-400" />
                    )}
                    <span className="text-[12px] font-medium text-zinc-200">{m.name}</span>
                    {selected && (
                      <Check className="ml-auto h-3 w-3" style={{ color: 'var(--mk-accent)' }} />
                    )}
                  </span>
                  {/* mini preview strip */}
                  <span
                    className="flex h-5 overflow-hidden rounded border border-white/[0.08]"
                    aria-hidden
                  >
                    <span
                      className="h-full w-1/2"
                      style={{
                        background: m.id === 'dark' ? '#02040a' : '#f4f6f8',
                        borderTop: m.id === 'dark' ? '1px solid rgba(94,234,212,.4)' : '1px solid rgba(20,184,166,.5)',
                      }}
                    />
                    <span
                      className="h-full w-1/2"
                      style={{
                        background: m.id === 'dark' ? '#0b0d15' : '#ffffff',
                      }}
                    />
                  </span>
                  <span className="text-[9.5px] leading-tight text-zinc-500">{m.note}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 rounded-md border border-white/[0.05] bg-white/[0.02] px-2 py-1.5 text-[10px] leading-snug text-zinc-500">
            Prefer Daylight for meetings, screenshots and shared reports — dark text on white
            paper stays crisp in print and projection. Your choice applies everywhere, instantly.
          </p>

          {/* accent swatches */}
          <div className="mb-2 mt-3 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
              Accent color
            </span>
            <span className="font-mono text-[9.5px] text-zinc-500">{accentColor}</span>
          </div>
          <div className="grid grid-cols-8 gap-1.5">
            {ACCENT_PRESETS.map((p) => {
              const selected = accentColor.toLowerCase() === p.hex.toLowerCase();
              return (
                <button
                  key={p.hex}
                  type="button"
                  onClick={() => setAccentColor(p.hex)}
                  className={cn(
                    'flex h-6 w-6 items-center justify-center rounded-md border transition-transform hover:scale-110',
                    selected ? 'border-white/60' : 'border-transparent'
                  )}
                  style={{ background: p.hex }}
                  title={p.name}
                  aria-label={`Accent ${p.name} ${p.hex}`}
                  aria-pressed={selected}
                >
                  {selected && <Check className="h-3 w-3 text-black/70 mix-blend-overlay" />}
                </button>
              );
            })}
          </div>

          {/* custom color */}
          <div className="mt-3 flex items-center gap-2">
            <label
              className="relative h-7 w-9 shrink-0 cursor-pointer overflow-hidden rounded-md border border-white/15"
              title="Pick any color"
            >
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(accentColor) ? accentColor : '#5eead4'}
                onChange={(e) => setAccentColor(e.target.value)}
                className="absolute -inset-2 h-[calc(100%+16px)] w-[calc(100%+16px)] cursor-pointer border-0 bg-transparent p-0"
                aria-label="Custom accent color picker"
              />
            </label>
            <input
              type="text"
              value={accentColor}
              onChange={(e) => {
                const v = e.target.value.trim();
                setAccentColor(v);
              }}
              placeholder="#5eead4"
              spellCheck={false}
              className={cn(
                'h-7 min-w-0 flex-1 rounded-md border border-white/[0.08] bg-white/[0.02] px-2',
                'font-mono text-[11px] text-zinc-200',
                'focus:border-teal-300/40 focus:outline-none'
              )}
              aria-label="Custom accent hex value"
            />
          </div>

          {/* live preview */}
          <div className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-2">
            <div className="flex items-center gap-2">
              <span
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ background: 'var(--mk-accent)' }}
              />
              <span
                className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  color: 'var(--mk-accent)',
                  background: 'color-mix(in oklab, var(--mk-accent) 14%, transparent)',
                  border: '1px solid color-mix(in oklab, var(--mk-accent) 35%, transparent)',
                }}
              >
                live accent
              </span>
              <span className="text-[10px] text-zinc-500">
                {deckTheme === 'dark' ? 'deep space' : 'daylight'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
