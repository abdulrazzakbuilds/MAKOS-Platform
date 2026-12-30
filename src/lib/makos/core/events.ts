// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/events.ts — Kernel event bus with a ring-buffer history.
// Replaces the data-plane's hook system + the knowledge-plane's event emitter with one
// synchronous bus that also feeds SSE streams and the metrics dashboard.
// ═══════════════════════════════════════════════════════════════════════════

import type { MakosEvent, MakosEventName, Plane } from './types';

type Listener = (event: MakosEvent) => void;

const RING_SIZE = 512;

class MakosEventBus {
  private listeners = new Map<MakosEventName, Set<Listener>>();
  private wildcard = new Set<Listener>();
  private ring: MakosEvent[] = [];
  private counter = 0;
  processed = 0;

  /** Subscribe to a specific event name. Returns an unsubscribe fn. */
  on(name: MakosEventName, listener: Listener): () => void {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name)!.add(listener);
    return () => this.listeners.get(name)?.delete(listener);
  }

  /** Subscribe to every event (metrics/audit sinks). */
  onAny(listener: Listener): () => void {
    this.wildcard.add(listener);
    return () => this.wildcard.delete(listener);
  }

  emit(
    name: MakosEventName,
    payload: Record<string, unknown>,
    meta?: { plane?: Plane; threadId?: string }
  ): MakosEvent {
    const event: MakosEvent = {
      id: `evt_${Date.now().toString(36)}_${(this.counter++).toString(36)}`,
      name,
      plane: meta?.plane,
      threadId: meta?.threadId,
      payload,
      at: new Date().toISOString(),
    };
    this.ring.push(event);
    if (this.ring.length > RING_SIZE) this.ring.shift();
    for (const l of this.listeners.get(name) ?? []) {
      try {
        l(event);
      } catch {
        /* listener isolation — the bus never dies */
      }
    }
    for (const l of this.wildcard) {
      try {
        l(event);
      } catch {
        /* noop */
      }
    }
    this.processed++;
    return event;
  }

  /** Recent events (newest last) — powers the activity feed. */
  recent(limit = 40, name?: MakosEventName): MakosEvent[] {
    const slice = name ? this.ring.filter((e) => e.name === name) : this.ring;
    return slice.slice(-limit);
  }
}

/** Kernel-scoped singleton (survives HMR via globalThis). */
const globalForBus = globalThis as unknown as { __makosBus?: MakosEventBus };
export const kernelBus: MakosEventBus = globalForBus.__makosBus ?? new MakosEventBus();
globalForBus.__makosBus = kernelBus;
