// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/config.ts — Unified configuration.
// Merge of the data-plane `_private/config.py`, the knowledge-plane env-based config and
// the orchestration-plane settings — expressed as a single typed kernel configuration with
// the `MAKOS_` environment prefix convention.
// ═══════════════════════════════════════════════════════════════════════════

import path from 'node:path';

export interface MakosConfig {
  /** Kernel identity */
  appName: string;
  kernelName: string;
  version: string;
  /** Default workspace slug bootstrapped on first boot */
  defaultWorkspace: string;
  /** LLM routing (Core plane) */
  llm: {
    primaryModel: string;
    fallbackModels: string[];
    temperature: number;
    maxTokens: number;
    /** LLM intent-classifier threshold below which the fast filter wins */
    routerConfidenceThreshold: number;
  };
  /** Venus knowledge plane */
  venus: {
    embeddingDim: number;
    defaultChunkSize: number;
    defaultChunkOverlap: number;
    defaultTopK: number;
    reranking: boolean;
    /** Max chars of assembled RAG context */
    maxContextChars: number;
  };
  /** Mercury data plane */
  mercury: {
    /** Hard cap on returned rows */
    maxRows: number;
    /** Read-only enforcement by default (the data-plane safety port) */
    readOnly: boolean;
    /** Demo analytics database path (SQLite) */
    demoDbPath: string;
    poolMax: number;
  };
  /** Mars action plane */
  mars: {
    /** Sandboxed workspace root — all file ops are jailed here */
    workspaceRoot: string;
    sandboxTimeoutMs: number;
    maxUploadBytes: number;
  };
  /** Kernel reliability */
  reliability: {
    /** Plane call retries */
    maxRetries: number;
    retryBackoffMs: number;
    /** Circuit breaker: failures within window that trip the breaker */
    breakerFailureThreshold: number;
    breakerWindowMs: number;
    /** Half-open probe after breaker trips */
    breakerCooldownMs: number;
  };
}

const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** Resolve the unified kernel configuration (env-aware, memoized). */
export function getMakosConfig(): MakosConfig {
  return {
    appName: 'MAKOS',
    kernelName: 'MAKOS',
    version: '0.7.0',
    defaultWorkspace: process.env.MAKOS_DEFAULT_WORKSPACE ?? 'prime-workspace',
    llm: {
      primaryModel: process.env.MAKOS_LLM_MODEL ?? 'glm-4.6',
      fallbackModels: (process.env.MAKOS_LLM_FALLBACKS ?? 'glm-4.5-air,glm-4-flash')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean),
      temperature: num(process.env.MAKOS_LLM_TEMPERATURE, 0.7),
      maxTokens: num(process.env.MAKOS_LLM_MAX_TOKENS, 4096),
      routerConfidenceThreshold: 0.7,
    },
    venus: {
      embeddingDim: num(process.env.MAKOS_EMBEDDING_DIM, 384),
      defaultChunkSize: num(process.env.MAKOS_CHUNK_SIZE, 1000),
      defaultChunkOverlap: num(process.env.MAKOS_CHUNK_OVERLAP, 200),
      defaultTopK: num(process.env.MAKOS_TOP_K, 5),
      reranking: (process.env.MAKOS_RERANKING ?? 'true') !== 'false',
      maxContextChars: num(process.env.MAKOS_MAX_CONTEXT_CHARS, 9000),
    },
    mercury: {
      maxRows: num(process.env.MAKOS_SQL_MAX_ROWS, 500),
      readOnly: (process.env.MAKOS_SQL_READONLY ?? 'true') !== 'false',
      demoDbPath: process.env.MAKOS_DEMO_DB ?? path.join(process.cwd(), 'db', 'analytics.db'),
      poolMax: 20,
    },
    mars: {
      workspaceRoot: process.env.MAKOS_MARS_ROOT ?? path.join(process.cwd(), 'storage', 'mars-workspace'),
      sandboxTimeoutMs: num(process.env.MAKOS_SANDBOX_TIMEOUT, 5000),
      maxUploadBytes: num(process.env.MAKOS_MAX_UPLOAD, 50 * 1024 * 1024),
    },
    reliability: {
      maxRetries: 3,
      retryBackoffMs: 250,
      breakerFailureThreshold: 5,
      breakerWindowMs: 60_000,
      breakerCooldownMs: 30_000,
    },
  };
}
