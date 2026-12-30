'use client';

/**
 * BootSequence — MAKOS v0.7 AGENT DECK cold start.
 *
 * The starting page of the system: the orbital mark draws itself in,
 * the MAKOS wordmark lands, the kernel checks scroll beneath it, and
 * the deck hands over to the Overview. Quiet, deliberate, space-grade.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import type { AccentName } from './types';
import { accent, BOOT_LINES, KERNEL_VERSION, KERNEL_BUILD } from './theme';
import { MakosBootMark } from './MakosLogo';
import { Starfield } from './Starfield';

const EASE = [0.25, 1, 0.5, 1] as const;

export function BootSequence({ onDone }: { onDone: () => void }) {
  const [visible, setVisible] = React.useState(0);
  const [allShown, setAllShown] = React.useState(false);
  const doneRef = React.useRef(false);

  const enter = React.useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone();
  }, [onDone]);

  // Boot lines land sequentially, each after its own delay.
  React.useEffect(() => {
    if (visible >= BOOT_LINES.length) {
      const t = setTimeout(() => setAllShown(true), 240);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setVisible((v) => v + 1), BOOT_LINES[visible].delayMs);
    return () => clearTimeout(t);
  }, [visible]);

  // Auto-enter shortly after the last line settles.
  React.useEffect(() => {
    if (!allShown) return;
    const t = setTimeout(enter, 950);
    return () => clearTimeout(t);
  }, [allShown, enter]);

  // Any key / click: first interaction completes the log, the next enters.
  React.useEffect(() => {
    const interact = () => {
      if (visible < BOOT_LINES.length) {
        setVisible(BOOT_LINES.length);
      } else if (allShown) {
        enter();
      }
    };
    window.addEventListener('keydown', interact);
    window.addEventListener('pointerdown', interact);
    return () => {
      window.removeEventListener('keydown', interact);
      window.removeEventListener('pointerdown', interact);
    };
  }, [visible, allShown, enter]);

  return (
    <motion.div
      className="fixed inset-0 z-[9000] flex cursor-pointer flex-col items-center justify-center overflow-hidden bg-[var(--mk-void)]"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.015, transition: { duration: 0.5, ease: EASE } }}
    >
      {/* deep-space layers */}
      <Starfield className="opacity-40" />
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(900px 520px at 50% 42%, rgba(94, 234, 212, 0.055), transparent 68%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-72"
        style={{
          background:
            'radial-gradient(720px 260px at 50% 120%, rgba(251, 191, 36, 0.045), transparent 70%)',
        }}
      />
      <div className="makos-grid pointer-events-none absolute inset-0 opacity-40" />

      {/* ── the lockup: mark → wordmark → tagline ─────────────────── */}
      <div className="relative flex flex-col items-center px-6">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3 }}
        >
          <MakosBootMark size={112} />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 14, letterSpacing: '0.7em' }}
          animate={{ opacity: 1, y: 0, letterSpacing: '0.4em' }}
          transition={{ delay: 0.95, duration: 0.85, ease: EASE }}
          className="makos-gradient-text mt-6 text-4xl font-semibold leading-none sm:text-5xl"
          style={{ textIndent: '0.4em' }}
        >
          MAKOS
        </motion.div>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1.35, duration: 0.6 }}
          className="mt-3 font-mono text-[10px] uppercase tracking-[0.34em] text-white/45 sm:text-[11px]"
          style={{ textIndent: '0.34em' }}
        >
          Multi-Agent Knowledge Operating System
        </motion.div>

        {/* hairline separator with node */}
        <motion.div
          initial={{ scaleX: 0, opacity: 0 }}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ delay: 1.5, duration: 0.7, ease: EASE }}
          className="relative mt-8 flex w-64 items-center sm:w-80"
        >
          <span className="h-px flex-1 bg-gradient-to-r from-transparent via-white/15 to-white/15" />
          <span className="mx-2 h-1 w-1 rounded-full bg-teal-300/70" />
          <span className="h-px flex-1 bg-gradient-to-l from-transparent via-white/15 to-white/15" />
        </motion.div>

        {/* ── kernel boot log ─────────────────────────────────────── */}
        <div className="mt-7 w-64 sm:w-80">
          <AnimatePresence>
            {BOOT_LINES.slice(0, visible).map((line, i) => {
              const acc = accent(line.statusAccent);
              return (
                <motion.div
                  key={line.text}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.22, ease: 'easeOut' }}
                  className="flex items-baseline gap-3 py-[5px] font-mono text-[11px] sm:text-xs"
                >
                  <span className="shrink-0 whitespace-nowrap text-white/70">{line.text}</span>
                  {line.status && (
                    <>
                      <span className="makos-leader mx-1 h-[3px] min-w-6 flex-1 opacity-70" />
                      <span
                        className={cn(
                          'flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-[11px] tracking-wider',
                          acc.text
                        )}
                      >
                        <span
                          className={cn(
                            'inline-block size-[5px] rounded-full animate-pulse-dot',
                            acc.dot
                          )}
                          style={{ animationDelay: `${i * 0.18}s` }}
                        />
                        {line.status}
                      </span>
                    </>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        {/* enter gate */}
        {visible >= BOOT_LINES.length && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="mt-8 flex items-center gap-2 font-mono text-[11px] tracking-[0.24em] text-white/45"
          >
            <span className="animate-boot-blink text-teal-300">&gt;</span>
            <span
              className={cn(
                'uppercase transition-opacity duration-300',
                allShown ? 'opacity-100 text-teal-300/90' : 'opacity-0'
              )}
            >
              Press any key to enter
            </span>
            <span className="animate-boot-blink inline-block h-3 w-[7px] bg-teal-300/90" />
          </motion.div>
        )}
      </div>

      {/* corner telemetry */}
      <div className="absolute bottom-4 left-5 font-mono text-[10px] uppercase tracking-[0.22em] text-white/35">
        {`${KERNEL_VERSION} // ${KERNEL_BUILD}`}
      </div>
      <div className="absolute bottom-4 right-5 font-mono text-[10px] uppercase tracking-[0.22em] text-white/25">
        Agent operations build
      </div>
    </motion.div>
  );
}
