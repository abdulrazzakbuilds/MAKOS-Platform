'use client';

/**
 * WindowFrame.tsx — a MAKOS desktop window.
 *
 * OS semantics implemented here:
 *  · drag by title bar (pointer events, position committed to the store)
 *  · drag-from-maximized restores bounds under the cursor
 *  · 8-direction resize with min-size + viewport clamps
 *  · minimize (kept mounted so app state survives), maximize, close
 *  · click anywhere to focus; z-order from the store
 *
 * Chrome: macOS-grade glass with Windows-style controls on the right.
 * The frame is a section[role=dialog] — fully keyboard and screen-reader
 * reachable via the dock, launchpad and ⌘K.
 */

import * as React from 'react';
import { motion } from 'framer-motion';
import { Minus, Square, X, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { WinBounds, WinState } from './os-store';
import { TOPBAR_H, useOsStore } from './os-store';
import type { AppMeta } from './app-registry';

const MIN_W = 420;
const MIN_H = 300;

interface InteractState {
  kind: 'drag' | 'resize';
  dir: string; // 'move' | n/s/e/w combos
  startX: number;
  startY: number;
  orig: WinBounds;
}

const HANDLES: Array<{ dir: string; className: string }> = [
  { dir: 'n', className: 'top-0 left-3 right-3 h-1.5 cursor-ns-resize' },
  { dir: 's', className: 'bottom-0 left-3 right-3 h-1.5 cursor-ns-resize' },
  { dir: 'e', className: 'right-0 top-3 bottom-3 w-1.5 cursor-ew-resize' },
  { dir: 'w', className: 'left-0 top-3 bottom-3 w-1.5 cursor-ew-resize' },
  { dir: 'ne', className: 'top-0 right-0 h-3 w-3 cursor-nesw-resize' },
  { dir: 'nw', className: 'top-0 left-0 h-3 w-3 cursor-nwse-resize' },
  { dir: 'se', className: 'bottom-0 right-0 h-3 w-3 cursor-nwse-resize' },
  { dir: 'sw', className: 'bottom-0 left-0 h-3 w-3 cursor-nesw-resize' },
];

export function WindowFrame({
  win,
  meta,
  focused,
  children,
}: {
  win: WinState;
  meta: AppMeta;
  focused: boolean;
  children: React.ReactNode;
}) {
  const focusApp = useOsStore((s) => s.focusApp);
  const closeApp = useOsStore((s) => s.closeApp);
  const minimizeApp = useOsStore((s) => s.minimizeApp);
  const toggleMaximize = useOsStore((s) => s.toggleMaximize);
  const setBounds = useOsStore((s) => s.setBounds);
  const viewport = useOsStore((s) => s.viewport);

  const interact = React.useRef<InteractState | null>(null);
  const [interacting, setInteracting] = React.useState(false);
  const Icon = meta.icon;

  // viewport captured via ref so drag/resize listeners don't re-bind mid-gesture
  const viewportRef = React.useRef(viewport);
  React.useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  /* ── drag / resize engine ─────────────────────────────────── */
  React.useEffect(() => {
    if (!interacting) return;

    const onMove = (e: PointerEvent) => {
      const st = interact.current;
      if (!st) return;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      const vp = viewportRef.current;

      if (st.kind === 'drag') {
        setBounds(win.appId, {
          ...st.orig,
          x: Math.min(Math.max(-st.orig.w + 120, st.orig.x + dx), vp.w - 120),
          y: Math.min(Math.max(TOPBAR_H + 2, st.orig.y + dy), vp.h - 72),
        });
        return;
      }

      // resize
      let { x, y, w, h } = st.orig;
      const dir = st.dir;
      if (dir.includes('e')) w = Math.max(MIN_W, Math.min(st.orig.w + dx, vp.w - 8 - st.orig.x));
      if (dir.includes('s')) h = Math.max(MIN_H, Math.min(st.orig.h + dy, vp.h - 24 - st.orig.y));
      if (dir.includes('w')) {
        const nx = Math.max(8, st.orig.x + dx);
        w = Math.max(MIN_W, st.orig.x + st.orig.w - nx);
        x = st.orig.x + st.orig.w - w;
      }
      if (dir.includes('n')) {
        const ny = Math.max(TOPBAR_H + 2, st.orig.y + dy);
        h = Math.max(MIN_H, st.orig.y + st.orig.h - ny);
        y = st.orig.y + st.orig.h - h;
      }
      setBounds(win.appId, { x, y, w, h });
    };

    const onUp = () => {
      interact.current = null;
      setInteracting(false);
      document.body.classList.remove('os-no-select');
    };

    document.body.classList.add('os-no-select');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      document.body.classList.remove('os-no-select');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [interacting, setBounds, win.appId]);

  const beginResize = (dir: string) => (e: React.PointerEvent) => {
    if (e.button !== 0 || win.maximized) return;
    focusApp(win.appId);
    interact.current = {
      kind: 'resize',
      dir,
      startX: e.clientX,
      startY: e.clientY,
      orig: win.bounds,
    };
    setInteracting(true);
  };

  const onTitlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-win-control]')) return;
    focusApp(win.appId);

    let orig = win.bounds;
    if (win.maximized) {
      // Restore under the cursor — the OS-standard drag-from-maximized.
      const restore = win.restore ?? win.bounds;
      orig = {
        ...restore,
        x: Math.max(8, Math.round(e.clientX - restore.w / 2)),
        y: Math.max(TOPBAR_H + 6, e.clientY - 22),
      };
      setBounds(win.appId, orig);
    }
    interact.current = { kind: 'drag', dir: 'move', startX: e.clientX, startY: e.clientY, orig };
    setInteracting(true);
  };

  const b = win.maximized
    ? { x: 0, y: TOPBAR_H, w: viewport.w, h: viewport.h - TOPBAR_H - 12 }
    : win.bounds;

  return (
    <motion.section
      role="dialog"
      aria-label={`${meta.name} — MAKOS`}
      initial={{ opacity: 0, scale: 0.96, y: 24 }}
      animate={{
        opacity: win.minimized ? 0 : 1,
        scale: win.minimized ? 0.9 : 1,
        y: win.minimized ? 80 : 0,
      }}
      exit={{ opacity: 0, scale: 0.93, y: 48, transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }}
      transition={{ type: 'spring', stiffness: 360, damping: 32 }}
      className={cn(
        'absolute flex flex-col overflow-hidden rounded-xl border shadow-[0_40px_110px_-28px_rgba(0,0,0,0.95),0_0_0_1px_rgba(255,255,255,0.02)]',
        'border-white/10 bg-[var(--mk-void)]/95 backdrop-blur-2xl',
        win.minimized && 'pointer-events-none',
        !interacting && !win.maximized && 'transition-[left,top,width,height] duration-200 ease-out',
        win.maximized && 'rounded-none border-x-0 border-b-0'
      )}
      style={{ left: b.x, top: b.y, width: b.w, height: b.h, zIndex: win.z }}
      onPointerDown={() => focusApp(win.appId)}
    >
      {/* focus accent line */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px transition-opacity duration-200"
        style={{
          opacity: focused ? 1 : 0,
          background: `linear-gradient(90deg, transparent, ${meta.accent}, transparent)`,
        }}
      />

      {/* ── title bar ─────────────────────────────────────── */}
      <header
        className={cn(
          'flex h-11 shrink-0 select-none items-center gap-2.5 border-b border-white/5 pl-3 pr-0',
          win.maximized ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
        )}
        onPointerDown={onTitlePointerDown}
        onDoubleClick={() => toggleMaximize(win.appId)}
      >
        <span
          className={cn(
            'flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-md border transition-opacity',
            !focused && 'opacity-60'
          )}
          style={{
            background: meta.accentSoft,
            borderColor: `${meta.accent}30`,
            color: meta.accent,
          }}
        >
          <Icon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span
            className={cn(
              'block truncate text-[13px] font-medium transition-colors',
              focused ? 'text-zinc-100' : 'text-zinc-400'
            )}
          >
            {meta.name}
          </span>
          <span className="block truncate text-[10px] text-zinc-500">{meta.tagline}</span>
        </span>

        {/* window controls — Windows placement, quiet hover */}
        <div className="flex h-full items-stretch">
          <button
            data-win-control
            onClick={() => minimizeApp(win.appId)}
            className="flex w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:bg-white/10 focus-visible:outline-none"
            aria-label={`Minimize ${meta.name}`}
            title="Minimize"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            data-win-control
            onClick={() => toggleMaximize(win.appId)}
            className="flex w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:bg-white/10 focus-visible:outline-none"
            aria-label={win.maximized ? `Restore ${meta.name}` : `Maximize ${meta.name}`}
            title={win.maximized ? 'Restore' : 'Maximize'}
          >
            {win.maximized ? <Copy className="h-3 w-3" /> : <Square className="h-3 w-3" />}
          </button>
          <button
            data-win-control
            onClick={() => closeApp(win.appId)}
            className="flex w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-[#c42b1c] hover:text-white focus-visible:bg-[#c42b1c] focus-visible:outline-none"
            aria-label={`Close ${meta.name}`}
            title="Close"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* ── content ────────────────────────────────────────── */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="makos-scroll relative min-h-0 flex-1 overflow-y-auto">{children}</div>
        {/* dim veil when unfocused — the OS "background window" cue */}
        {!focused && (
          <span aria-hidden className="pointer-events-none absolute inset-0 bg-black/25" />
        )}
      </div>

      {/* ── resize handles ─────────────────────────────────── */}
      {!win.maximized &&
        HANDLES.map((h) => (
          <span
            key={h.dir}
            role="presentation"
            className={cn('absolute z-10', h.className)}
            onPointerDown={beginResize(h.dir)}
          />
        ))}
    </motion.section>
  );
}
