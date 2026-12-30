/**
 * Shared OS shell types.
 */

export interface KernelHealth {
  uptimeMs: number;
  planes: Array<{
    plane: string;
    healthy: boolean;
    circuitOpen: boolean;
    latencyEmaMs: number;
    totalCalls: number;
    totalErrors: number;
  }>;
  tokensUsed: number;
  llmCalls: number;
  eventsProcessed: number;
  activeThreads: number;
  version: string;
}
