/**
 * MAKOS design tokens — v0.7 AGENT DECK space system.
 * Aurora mint primary + amber / emerald / vermilion / rose for state.
 * Quiet space: everything reads as a calm operations deck, never neon.
 */
import type { Plane } from '@/types/makos';
import type { AccentName } from './types';

/** Chart palette cycle — used by recharts renderers. */
export const CHART_PALETTE = [
  '#f59e0b', // amber
  '#10b981', // emerald
  '#ff4d2e', // vermilion
  '#f43f5e', // rose
  '#fbbf24', // amber-300 (warm extension)
  '#34d399', // emerald-300
  '#ff7a5c', // vermilion-soft
  '#fb7185', // rose-300
] as const;

export const CHART_NEUTRAL = '#d4a574'; // warm neutral for axis/grid hints

export interface AccentTokens {
  hex: string;
  soft: string; // rgba soft fill
  text: string;
  bgSoft: string;
  border: string;
  dot: string;
  glow: string;
  glowStrong: string;
  chip: string;
}

export const ACCENTS: Record<Exclude<AccentName, 'neutral'>, AccentTokens> & {
  neutral: AccentTokens;
} = {
  amber: {
    hex: '#f59e0b',
    soft: 'rgba(245, 158, 11, 0.14)',
    text: 'text-amber-400',
    bgSoft: 'bg-amber-400/10',
    border: 'border-amber-400/30',
    dot: 'bg-amber-400',
    glow: 'glow-amber',
    glowStrong: 'glow-amber-strong',
    chip: 'text-amber-400 border-amber-400/30 bg-amber-400/10',
  },
  emerald: {
    hex: '#10b981',
    soft: 'rgba(16, 185, 129, 0.14)',
    text: 'text-emerald-400',
    bgSoft: 'bg-emerald-400/10',
    border: 'border-emerald-400/30',
    dot: 'bg-emerald-400',
    glow: 'glow-emerald',
    glowStrong: 'glow-emerald-strong',
    chip: 'text-emerald-400 border-emerald-400/30 bg-emerald-400/10',
  },
  vermilion: {
    hex: '#ff4d2e',
    soft: 'rgba(255, 77, 46, 0.14)',
    text: 'text-[#ff6a4d]',
    bgSoft: 'bg-[#ff4d2e]/10',
    border: 'border-[#ff4d2e]/30',
    dot: 'bg-[#ff4d2e]',
    glow: 'glow-vermilion',
    glowStrong: 'glow-vermilion',
    chip: 'text-[#ff6a4d] border-[#ff4d2e]/30 bg-[#ff4d2e]/10',
  },
  rose: {
    hex: '#f43f5e',
    soft: 'rgba(244, 63, 94, 0.14)',
    text: 'text-rose-400',
    bgSoft: 'bg-rose-400/10',
    border: 'border-rose-400/30',
    dot: 'bg-rose-400',
    glow: 'glow-rose',
    glowStrong: 'glow-rose',
    chip: 'text-rose-400 border-rose-400/30 bg-rose-400/10',
  },
  neutral: {
    hex: '#d4a574',
    soft: 'rgba(255, 255, 255, 0.08)',
    text: 'text-white/60',
    bgSoft: 'bg-white/5',
    border: 'border-white/15',
    dot: 'bg-white/50',
    glow: '',
    glowStrong: '',
    chip: 'text-white/60 border-white/15 bg-white/5',
  },
};

export function accent(name: AccentName | undefined): AccentTokens {
  if (name && name in ACCENTS) return ACCENTS[name];
  return ACCENTS.neutral;
}

/** Plane → tag + accent for static chrome (SystemStatus planes carry their own). */
export const PLANE_TAG: Record<Plane, string> = {
  core: 'KERNEL',
  // User-facing labels speak product language, not internal codenames.
  mercury: 'DATA',
  venus: 'KNOWLEDGE',
  mars: 'ACTION',
  agents: 'AGENTS',
  humain: 'HUMAIN',
};

export const PLANE_SUBTITLE: Record<Plane, string> = {
  core: 'kernel_plane',
  mercury: 'data_plane',
  venus: 'knowledge_plane',
  mars: 'action_plane',
  agents: 'agents.mesh',
  humain: 'master_agent',
};

export const PLANE_ACCENT: Record<Plane, AccentName> = {
  core: 'amber',
  mercury: 'rose',
  venus: 'emerald',
  mars: 'vermilion',
  agents: 'amber',
  humain: 'rose',
};

export const ALL_PLANES: Plane[] = ['core', 'mercury', 'venus', 'mars', 'agents', 'humain'];

/* ------------------------------ boot sequence ------------------------------ */

export interface BootLine {
  text: string;
  status?: string; // trailing status chip (ONLINE / LINKED / READY)
  statusAccent?: AccentName;
  delayMs: number; // stagger after previous line
}

export const BOOT_LINES: BootLine[] = [
  { text: 'MAKOS v0.9.0 — igniting the super deck', delayMs: 420 },
  { text: 'Super RAG — Key Map, graph and Spider sources', status: 'ready', statusAccent: 'emerald', delayMs: 170 },
  { text: 'Agent runtime and skills', status: 'linked', statusAccent: 'emerald', delayMs: 150 },
  { text: 'Z.ai gateway + local model runtime', status: 'connected', statusAccent: 'emerald', delayMs: 160 },
  { text: 'Missions and workflows', status: 'armed', statusAccent: 'emerald', delayMs: 140 },
  { text: 'Memory Core — long-task checkpoints armed', status: 'awake', statusAccent: 'amber', delayMs: 180 },
];

export const KERNEL_VERSION = 'MAKOS v0.19.0';
export const KERNEL_BUILD = 'CONTEXT ENGINE';
