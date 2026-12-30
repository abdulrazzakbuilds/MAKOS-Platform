'use client';

/**
 * The MAKOS mark - a hexagonal orbit node with a knowledge core.
 * One geometry, drawn in currentColor so it inherits every context.
 */
export function MakosMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden
      className={className}
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Orbit ring */}
      <circle
        cx="16"
        cy="16"
        r="12.5"
        stroke="currentColor"
        strokeWidth="2"
        className="opacity-90"
      />
      {/* Knowledge core */}
      <circle cx="16" cy="16" r="5" fill="currentColor" />
      {/* Orbit nodes - the agents around the knowledge core */}
      <circle cx="16" cy="3.5" r="2.4" fill="currentColor" />
      <circle cx="26.8" cy="22.2" r="2.4" fill="currentColor" className="opacity-60" />
      <circle cx="5.2" cy="22.2" r="2.4" fill="currentColor" className="opacity-60" />
    </svg>
  );
}

/** Compact emblem for dense surfaces (favicon-style). */
export function MakosGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden className={className}>
      <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="2.5" />
      <circle cx="16" cy="16" r="4.5" fill="currentColor" />
      <circle cx="16" cy="3.5" r="2.6" fill="currentColor" />
    </svg>
  );
}
