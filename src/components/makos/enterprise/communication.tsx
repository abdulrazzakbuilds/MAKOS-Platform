'use client';

// enterprise/communication.tsx - the Communication Centre (§6.6):
// three panes - channels, thread, composer. Membership is enforced
// server-side on every read and write.

import * as React from 'react';
import { motion } from 'framer-motion';
import { Send, Lock, Hash, Radio, MessageSquare, Building2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { entApi, StateResponse, MessageDto, Persona } from './api';
import { MessageBubble, SectionHead } from './widgets';

export function Communication({ state, persona, onMessagePosted }: { state: StateResponse; persona: string; onMessagePosted?: () => void }) {
  const [channel, setChannel] = React.useState<string>('#company-announcements');
  const [messages, setMessages] = React.useState<MessageDto[]>([]);
  const [members, setMembers] = React.useState<string[]>([]);
  const [draft, setDraft] = React.useState('');
  const [denied, setDenied] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  const activePersona = state.personas.find((p) => p.demoCode === persona);

  const load = React.useCallback(async (name: string) => {
    const res = await entApi.channel(name, persona);
    if (res.ok) {
      setMessages(res.messages);
      setMembers(res.members);
      setDenied(null);
    } else {
      setMessages([]);
      setMembers([]);
      setDenied(name);
    }
  }, [persona]);

  React.useEffect(() => { void load(channel); }, [channel, load]);

  const post = React.useCallback(async () => {
    if (!draft.trim()) return;
    setSending(true);
    const res = await entApi.work({ action: 'message.post', actorCode: persona, channelName: channel, body: draft.trim() });
    setSending(false);
    if (res.ok) {
      setDraft('');
      onMessagePosted?.();
      await load(channel);
    } else {
      setDenied(res.error?.message ?? 'Message rejected');
    }
  }, [draft, persona, channel, load, onMessagePosted]);

  // Case channels appear when investigations exist
  const caseChannels = state.channels.filter((c) => c.channelType === 'case');
  const allChannels = [...state.channels.filter((c) => c.channelType !== 'case'), ...caseChannels];

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
      {/* channel list */}
      <section className="mk-surface h-fit rounded-2xl p-3">
        <p className="px-1 font-mono text-[10px] uppercase tracking-widest text-[var(--mk-ink-soft)]">Channels</p>
        <div className="mt-2 space-y-1">
          {allChannels.map((c) => {
            const locked = c.channelType === 'department' && !!activePersona && !allowedIn(c, activePersona);
            return (
              <button
                key={c.name}
                onClick={() => setChannel(c.name)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors',
                  channel === c.name ? 'bg-[var(--mk-accent)]/10 text-[var(--mk-accent)]' : 'text-[var(--mk-ink-soft)] hover:bg-[var(--mk-sunken)]'
                )}
              >
                {c.channelType === 'system' ? <Radio className="h-3.5 w-3.5 shrink-0" /> : c.channelType === 'case' ? <MessageSquare className="h-3.5 w-3.5 shrink-0" /> : <Hash className="h-3.5 w-3.5 shrink-0" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-medium">{c.name.replace('#', '')}</span>
                  <span className="block truncate text-[10px] opacity-70">{c.description}</span>
                </span>
                {locked ? <Lock className="h-3 w-3 shrink-0 opacity-60" /> : <span className="font-mono text-[10px] opacity-70">{c.messageCount}</span>}
              </button>
            );
          })}
        </div>
        <p className="mt-3 rounded-lg bg-[var(--mk-sunken)] px-2 py-1.5 text-[10.5px] leading-relaxed text-[var(--mk-ink-soft)]">
          Channel membership is evaluated server-side on every read and write. Department channels stay private to their departments.
        </p>
      </section>

      {/* thread */}
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead
          eyebrow={channel}
          title="Thread"
          note={denied ? `Access denied - ${activePersona?.displayName} is not a member of this channel.` : `${members.length || ' - '} members · messages carry their origin label (employee / system / MAKOS agent).`}
        />
        <div className="makos-scroll mt-3 max-h-[480px] space-y-3 overflow-y-auto pr-1">
          {messages.map((m) => <MessageBubble key={m.id} message={m} personas={state.personas} />)}
          {messages.length === 0 && !denied && <p className="text-[12px] text-[var(--mk-ink-soft)]">No messages yet.</p>}
        </div>
        {!denied ? (
          <div className="mt-3 flex gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void post(); }}
              placeholder={`Message ${channel} as ${activePersona?.displayName ?? ' - '}…`}
              className="flex-1 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2 text-[12.5px] text-[var(--mk-ink)] outline-none placeholder:text-[var(--mk-ink-soft)] focus:border-[var(--mk-accent)]/60"
            />
            <button onClick={() => void post()} disabled={sending || !draft.trim()} className="mk-accent-btn flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-semibold disabled:opacity-40">
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <p className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-300">
            The Communication Service refused the read - cross-department channel access requires membership. Switch to a persona from the channel's department.
          </p>
        )}
      </section>
    </div>
  );
}

function allowedIn(c: { channelType: string; departmentCode: string | null; name: string }, p: Persona): boolean {
  if (c.channelType !== 'department') return true;
  if (!c.departmentCode) return true;
  const DEPT_MEMBERS: Record<string, string[]> = {
    '#procurement-operations': ['procurement', 'exec', 'it'],
    '#finance-ap': ['finance', 'exec', 'it'],
    '#receiving-warehouse': ['receiving', 'procurement', 'exec', 'it'],
    '#supplier-management': ['supplier', 'compliance', 'exec', 'it'],
    '#risk-compliance': ['compliance', 'exec', 'it'],
  };
  return (DEPT_MEMBERS[c.name] ?? [c.departmentCode]).includes(p.departmentCode);
}
