'use client';

/**
 * MAKOS release notes - quiet, product-language changelog surface.
 * The version chip in the footer carries a small amber dot until this
 * build's notes have been opened once. Bump KERNEL_VERSION in theme.ts
 * and CURRENT_RELEASE below together.
 */
import * as React from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { KERNEL_VERSION } from './theme';
import { cn } from '@/lib/utils';

interface ReleaseNoteItem {
  version: string;
  label: string;
  items: string[];
  history?: ReleaseNoteItem[];
}

/** The current release - one line per capability, sentence case, no jargon. */
export const CURRENT_RELEASE: ReleaseNoteItem = {
  version: 'v0.19.0',
  label: 'One company, one base - the unified intelligence and the working company',
  items: [
    'One company everywhere - the organization and the company workload describe the same MARZ Enterprises: the same people, departments and approvals from the gateway to the audit trail',
    'One seat, every surface - switch the seat once at the system bar and My Work, Communication, the cases and the approvals all follow; there is no second persona station anywhere',
    'The unified intelligence, stated once - the company knowledge map and its expert rules resolve through the KEV decision model at the center, with retrieval, document context and the data pipelines working simultaneously behind every answer',
    'The engineering stays behind the business view - employees meet the intelligence as the grounded answers they receive; the reasoning core, the context engine and the data studio are simply not in their world',
    'My Work - the working day as one surface: assigned tasks with live actions, the approval queue, and the investigations that take a flagged purchase from cold start to verified action',
    'Communication - the department channels the work runs through, with membership enforced on every read and write',
    'The Company Desk for administrators - the company view: departments and live workload, the real purchase-to-pay data, the trace and audit trail, and the laboratory',
  ],
  history: [
    {
      version: 'v0.13.0',
      label: 'The Organization Core - company, access control and the first installable product',
      items: [
    'The company inside MAKOS - registration, departments, managers and people with the onboarding wizard that walks the setup from legal entity to security validation',
    'An access-control engine that decides every protected operation - roles, attribute policies, resource grants and delegated agent authority in one fail-closed decision, with deny always dominant and every decision audit-logged',
    'The Department Exchange - departments request work and information from each other through a governed lifecycle; the receiving side approves exactly what is shared, for whom, until when, with field masking and instant revocation',
    'Agent authority that is delegated, not inherited - scoped, expiring capability tokens revalidated before every action; agents never run with human sessions',
    'Your organization\'s own databases, connected - PostgreSQL, MySQL, MariaDB, MongoDB, Redis, DuckDB and SQLite through real drivers, read-only by design and sealed with AES-256-GCM at rest',
    'A security validation suite you can run before rollout - thirteen boundary tests prove cross-department denial, classification ceilings and grant revocation hold',
    'The first installable product package - Dockerfile, Compose stack, install scripts, backup and restore, CI and release pipelines, and the operations documentation set',
  ],
  history: [
    {
      version: 'v0.12.0',
      label: 'The Context Engine - MCTX, the .mctx context-intelligence core',
      items: [
    'A context-intelligence layer around Super RAG - the knowledge corpus compiles once into a portable .mctx artifact (a standard SQLite database, application id 1296258136) instead of being re-chunked and re-sent for every prompt',
    'The Context Engine surface - artifact identity, generation, corpus counts, deep integrity verification and the compiled source registry, all in the deck',
    'Token-budgeted context bundles - every query returns the smallest sufficient evidence with exact locators, hashes and revision ids; the engine says insufficient instead of padding',
    'Progressive expansion - signed, expiring handles let agents request deeper exact evidence on demand, and agent-audience queries never see private knowledge',
    'A security gate before anything is compiled - credential files and secret material are blocked, sensitive values are redacted, nothing leaks into the index',
    'Super RAG bridge - the evidence pack compiles into a context bundle in shadow mode (the answer path is unchanged; rollback is a feature flag), with compile-on-ingest hooks for Spider pages and workspace documents',
    'Open surfaces - an HTTP API, four MCP tools (query, expand, workspace map, compile status) and a downloadable portable artifact in the community format',
  ],
    },
    {
      version: 'v0.11.0',
      label: 'The Reasoning Core - knowledge, rules and verified execution',
      items: [
    'A decision engine inside the system - typed knowledge with evidence and temporal validity, deterministic rules, goal-to-plan execution and independent verification, with zero model calls on the compliance path',
    'Knowledge explorer - every fact carries truth status, provenance and evidence references; unknown is never false, contradictions are preserved for you to resolve',
    'Rule studio - declarative, versioned rules compiled to a safe expression engine; a regression test bench gates every rule before it goes live',
    'Planner and durable execution - goals compile into validated task graphs; every step runs through the policy gate, checkpoints persist, and interrupted audits resume exactly where they stopped',
    'Independent verification - a task only completes when postconditions and report reconciliations are independently checked, never because an agent said done',
    'Decision provider - an optional local decision model ranks pre-filtered candidates only; without it the deterministic policy decides, and no model can ever authorize anything',
    'Hash-chained decision traces - every step from intake to verification is recorded, append-only and tamper-evident',
    'The whole core ships as one product surface in the deck, and the runtime now runs with a larger memory ceiling for the growing system',
      ],
    },
    {
      version: 'v0.10.0',
      label: 'The Unified Deck - working agents, real connections',
      items: [
        'Model connections - bring your own keys for 20+ providers plus local runtimes, probed live',
        'Agents actually run everywhere - missions, workflows and actions dispatch to real AI employees',
        'Workflow automations on a cadence with the at-most-once scheduler',
        'One visual system across every section - glass, motion, company-grade white reports',
      ],
    },
    {
      version: 'v0.9.0',
      label: 'Super RAG + Memory Core - the resilient build',
      items: [
    'Super RAG - Octopus X plans the retrieval, then five lanes run: Key Map, hybrid BM25+vector, live SQL, the knowledge graph, and real Spider web crawls',
    'Every answer carries an evidence pack - sources, methods, versions, content hashes - and a citation verifier that flags unsupported claims',
    'Memory proposals - grounded answers propose reusable memories; you approve, MAKOS persists',
    'Memory Core - long missions checkpoint after every step: if an AI stops at step 44 of 50, a new AI resumes from exactly 44 with zero loss',
    'Spider sources - approve external pages, crawl them, and every acquisition is hashed and versioned (new version when content changes)',
    'New hires - Antigravity, the agentic engineer, and local models: Ollama, LM Studio, vLLM (Gemma, Llama, Qwen, Mistral) run privately on your machine',
    'Tools arsenal - a browser operator (open, follow, extract) and a computer operator (system snapshot, processes, launch) join the belt',
    'Theme studio - a bright daylight build of the whole deck plus your own custom accent color',
    'A new realistic logo with living orbits - satellites travel the rings',
    'NEW v0.9.1 - the Tool/Skill Library: 488 raw-extracted entries - 199 agent personas you can hire straight into AI HQ, 186 skill playbooks and 103 command workflows you can attach to employees',
      ],
    },
  ],
    },
  ],
};

const SEEN_KEY = 'makos-release-seen';

export function ReleaseNote({ className }: { className?: string }) {
  const [unseen, setUnseen] = React.useState(false);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    try {
      setUnseen(window.localStorage.getItem(SEEN_KEY) !== CURRENT_RELEASE.version);
    } catch {
      /* private mode */
    }
  }, []);

  const handleOpenChange = React.useCallback((next: boolean) => {
    setOpen(next);
    if (next) {
      try {
        window.localStorage.setItem(SEEN_KEY, CURRENT_RELEASE.version);
      } catch {
        /* private mode */
      }
      setUnseen(false);
    }
  }, []);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`What is new in MAKOS ${CURRENT_RELEASE.version}`}
          className={cn(
            'flex shrink-0 items-center gap-1.5 rounded-md -ml-1 px-1 py-0.5 text-[11px] transition-colors duration-150 hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400/50',
            open ? 'text-zinc-300' : 'text-zinc-500',
            className
          )}
        >
          {unseen && (
            <span className="size-1.5 shrink-0 rounded-full bg-amber-400 animate-pulse-dot" aria-hidden />
          )}
          <span>{KERNEL_VERSION}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-80 rounded-xl border-white/[0.07] bg-[var(--mk-void)] p-0 text-zinc-200 shadow-[0_12px_40px_rgba(0,0,0,0.5)]"
      >
        <div className="flex items-baseline justify-between gap-3 border-b border-white/[0.06] px-4 py-3">
          <span className="font-mono text-[12px] font-semibold tracking-wide text-zinc-100">
            MAKOS {CURRENT_RELEASE.version}
          </span>
          <span className="text-[10.5px] uppercase tracking-[0.08em] text-amber-300/80">
            {CURRENT_RELEASE.label}
          </span>
        </div>
        <ul className="space-y-2.5 px-4 py-3.5">
          {CURRENT_RELEASE.items.map((item) => (
            <li key={item} className="flex gap-2.5 text-[12.5px] leading-relaxed text-zinc-400">
              <span className="mt-[7px] size-1 shrink-0 rounded-full bg-emerald-400/70" aria-hidden />
              <span>{item}</span>
            </li>
          ))}
          {CURRENT_RELEASE.history?.map((rel) => (
            <li key={rel.version} className="mt-2 border-t border-white/[0.06] pt-2.5 text-[11.5px] leading-relaxed text-zinc-500">
              <span className="font-mono text-[10.5px] font-semibold text-zinc-400">{rel.version}</span>
              {' - '}{rel.label}
            </li>
          ))}
        </ul>
        <p className="border-t border-white/[0.06] px-4 py-2.5 text-[11px] text-zinc-600">
          Multi-Agent Knowledge Operating System - powered by Z.ai GLM.
        </p>
      </PopoverContent>
    </Popover>
  );
}
