/**
 * MAKOS cross-view store — tiny zustand slice for view routing and
 * cross-view prompt hand-offs (e.g. Data Studio → Agents).
 */
import { create } from 'zustand';
import type { AgentDraft, ViewId } from './types';

interface MakosStore {
  view: ViewId;
  setView: (view: ViewId) => void;
  /** Pending prompt to hand to an agent console (cleared on consume). */
  agentDraft: AgentDraft | null;
  setAgentDraft: (draft: AgentDraft | null) => void;
  /** Pending prompt to prefill unified chat (cleared on consume). */
  chatDraft: string | null;
  setChatDraft: (draft: string | null) => void;
}

export const useMakosStore = create<MakosStore>((set) => ({
  view: 'humain',
  setView: (view) => set({ view }),
  agentDraft: null,
  setAgentDraft: (agentDraft) => set({ agentDraft }),
  chatDraft: null,
  setChatDraft: (chatDraft) => set({ chatDraft }),
}));
