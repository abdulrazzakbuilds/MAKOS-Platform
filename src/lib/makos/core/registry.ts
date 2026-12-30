// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/registry.ts — Plane registry, health tracking & circuit breaker.
// Fuses the orchestration-plane's service supervision with the data-plane's component health model.
// Every engine call flows through `invokePlane` for retries + breaker gating.
// ═══════════════════════════════════════════════════════════════════════════

import { getMakosConfig } from './config';
import { kernelBus } from './events';
import type { Plane, PlaneHealthState } from './types';

type PlaneId = Exclude<Plane, 'mesh'>;

class PlaneRegistry {
  private health = new Map<PlaneId, PlaneHealthState>();
  private startedAt = Date.now();

  constructor() {
    for (const plane of ['core', 'mercury', 'venus', 'mars'] as PlaneId[]) {
      this.health.set(plane, {
        plane,
        healthy: true,
        consecutiveFailures: 0,
        lastCheckAt: new Date().toISOString(),
        circuitOpen: false,
        latencyEmaMs: 0,
        totalCalls: 0,
        totalErrors: 0,
      });
    }
  }

  snapshot(): PlaneHealthState[] {
    return [...this.health.values()].map((h) => ({ ...h }));
  }

  get(plane: PlaneId): PlaneHealthState {
    // Re-evaluate breaker cooldown (half-open probing)
    const cfg = getMakosConfig().reliability;
    const state = this.health.get(plane)!;
    if (
      state.circuitOpen &&
      state.openedAt &&
      Date.now() - new Date(state.openedAt).getTime() > cfg.breakerCooldownMs
    ) {
      state.circuitOpen = false;
      state.consecutiveFailures = 0;
      kernelBus.emit('plane.health', { plane, transition: 'half-open' }, { plane });
    }
    return state;
  }

  private recordStart(plane: PlaneId) {
    const s = this.health.get(plane)!;
    s.totalCalls++;
    s.lastCheckAt = new Date().toISOString();
  }

  private recordSuccess(plane: PlaneId, durationMs: number) {
    const s = this.health.get(plane)!;
    s.consecutiveFailures = 0;
    s.healthy = true;
    s.latencyEmaMs = s.latencyEmaMs === 0 ? durationMs : s.latencyEmaMs * 0.7 + durationMs * 0.3;
    kernelBus.emit('plane.health', { plane, healthy: true, durationMs }, { plane });
  }

  private recordFailure(plane: PlaneId, error: string) {
    const cfg = getMakosConfig().reliability;
    const s = this.health.get(plane)!;
    s.consecutiveFailures++;
    s.totalErrors++;
    s.lastError = error;
    if (s.consecutiveFailures >= cfg.breakerFailureThreshold && !s.circuitOpen) {
      s.circuitOpen = true;
      s.openedAt = new Date().toISOString();
      s.healthy = false;
      kernelBus.emit('plane.health', { plane, transition: 'breaker-open', error }, { plane });
    }
    kernelBus.emit('plane.health', { plane, healthy: s.healthy, error }, { plane });
  }

  /**
   * Execute a plane capability with retry + circuit-breaker semantics.
   * Mirrors the reliability mandate: 3 attempts, exponential backoff,
   * breaker trips after N failures inside the window.
   */
  async invokePlane<T>(
    plane: PlaneId,
    capability: string,
    fn: () => Promise<T>,
    opts?: { retries?: number }
  ): Promise<T> {
    const cfg = getMakosConfig().reliability;
    const state = this.get(plane);
    if (state.circuitOpen) {
      throw new Error(
        `Plane ${plane} circuit breaker is OPEN (recent failures). Capability "${capability}" short-circuited.`
      );
    }
    const maxAttempts = opts?.retries ?? cfg.maxRetries;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) this.recordStart(plane);
      else this.recordStart(plane);
      const t0 = Date.now();
      try {
        const out = await fn();
        this.recordSuccess(plane, Date.now() - t0);
        return out;
      } catch (err) {
        lastError = err;
        this.recordFailure(plane, err instanceof Error ? err.message : String(err));
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, cfg.retryBackoffMs * 2 ** (attempt - 1)));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  uptimeMs(): number {
    return Date.now() - this.startedAt;
  }
}

const globalForRegistry = globalThis as unknown as { __makosRegistry?: PlaneRegistry };
export const planeRegistry: PlaneRegistry =
  globalForRegistry.__makosRegistry ?? new PlaneRegistry();
globalForRegistry.__makosRegistry = planeRegistry;
