'use client';

// ═════════════════════════════════════════════════════════════════════════
// skill-forge.tsx — Skill Forge (capability registry design)
// + the Tool/Skill Library (the professional library merger).
// Browse the registry · run skills · hire from the 488-entry library.
// ═════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Sparkles, Play, Loader2, Library, Hammer } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { makos, type SkillView } from '@/lib/makos-client';
import { Section, Stat, PlaneBadge, EmptyState, Mono } from './legacy-shared';
import { AgentLibraryPanel } from './agent-library-panel';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

type ForgeTab = 'forge' | 'library';

export function SkillForge() {
  const [tab, setTab] = useState<ForgeTab>('forge');
  const [skills, setSkills] = useState<SkillView[]>([]);
  const [selected, setSelected] = useState<SkillView | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [output, setOutput] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const list = await makos.skills();
      setSkills(list);
      setSelected((prev) => list.find((s) => s.slug === prev?.slug) ?? list[0] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load skills');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectedSlug = selected?.slug;
  useEffect(() => {
    if (selectedSlug) {
      const skill = skills.find((s) => s.slug === selectedSlug);
      if (skill) {
        const initial: Record<string, string> = {};
        skill.definition.params.forEach((p) => (initial[p.name] = ''));
        setInputs(initial);
        setOutput(null);
      }
    }
  }, [selectedSlug]);

  const run = useCallback(async () => {
    if (!selected || running) return;
    setRunning(true);
    setError(null);
    setOutput(null);
    try {
      const result = await makos.runSkill(
        selected.slug,
        Object.fromEntries(Object.entries(inputs).filter(([, v]) => v.trim() !== ''))
      );
      setOutput(result.output);
      void refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Skill execution failed');
    } finally {
      setRunning(false);
    }
  }, [selected, inputs, running, refresh]);

  const byPlane = {
    mercury: skills.filter((s) => s.plane === 'mercury').length,
    venus: skills.filter((s) => s.plane === 'venus').length,
    mars: skills.filter((s) => s.plane === 'mars').length,
  };

  return (
    <div className="space-y-5">
      {/* ── Forge ⇄ Library switch ── */}
      <div className="flex items-center gap-2">
        <div className="flex rounded-xl border border-white/[0.08] bg-white/[0.02] p-1">
          <button
            type="button"
            onClick={() => setTab('forge')}
            className={cn(
              'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors',
              tab === 'forge' ? 'text-black' : 'text-zinc-400 hover:text-zinc-200'
            )}
            style={tab === 'forge' ? { background: 'var(--mk-accent)' } : undefined}
          >
            <Hammer className="h-3.5 w-3.5" aria-hidden />
            Skill Forge
          </button>
          <button
            type="button"
            onClick={() => setTab('library')}
            className={cn(
              'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors',
              tab === 'library' ? 'text-black' : 'text-zinc-400 hover:text-zinc-200'
            )}
            style={tab === 'library' ? { background: 'var(--mk-accent)' } : undefined}
          >
            <Library className="h-3.5 w-3.5" aria-hidden />
            Tool / Skill Library
            <span className={cn('rounded-full px-1.5 py-0.5 font-mono text-[9px]', tab === 'library' ? 'text-black/70' : 'bg-white/[0.07] text-zinc-400')}>
              488
            </span>
          </button>
        </div>
      </div>

      {tab === 'library' ? (
        <AgentLibraryPanel onHired={() => undefined} />
      ) : (
        <>
      <Section
        title="Skill Forge"
        subtitle="The capabilities your AI workforce can be trusted with — defined, reviewed and measured."
        plane="core"
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Registry" value={skills.length} plane="core" hint="installed skills" />
          <Stat label="Data skills" value={byPlane.mercury} plane="mercury" hint="SQL · profiling" />
          <Stat label="Knowledge" value={byPlane.venus} plane="venus" hint="summarization" />
          <Stat label="Action" value={byPlane.mars} plane="mars" hint="SOP compilation" />
        </div>
        {error && (
          <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>
        )}
      </Section>

      <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
        <Section title="Registry" plane="core" className="p-4">
          <div className="makos-scroll max-h-[520px] space-y-2 overflow-y-auto pr-1">
            {skills.map((skill, i) => (
              <motion.button
                key={skill.slug}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: Math.min(i * 0.03, 0.3) }}
                onClick={() => setSelected(skill)}
                className={cn(
                  'w-full rounded-xl border px-3 py-2.5 text-left transition-all',
                  selected?.slug === skill.slug
                    ? 'border-plane-core/40 bg-plane-core/10 plane-glow-core'
                    : 'border-border/60 hover:border-plane-core/30 hover:bg-plane-core/5'
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="text-base">{skill.icon}</span>
                  <span className="truncate text-xs font-medium">{skill.name}</span>
                  <span className="ml-auto shrink-0 font-mono text-[9px] text-muted-foreground">v{skill.version}</span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <PlaneBadge plane={skill.plane} size="sm" />
                  <span className="font-mono text-[9px] text-muted-foreground">{skill.usageCount} runs</span>
                </div>
              </motion.button>
            ))}
            {skills.length === 0 && <EmptyState glyph="⚡" title="No skills registered" />}
          </div>
        </Section>

        {selected ? (
          <div className="space-y-4">
            <Section
              title={`${selected.icon} ${selected.name}`}
              subtitle={selected.description}
              plane={selected.plane}
              actions={<Mono>{selected.slug}</Mono>}
            >
              <div className="space-y-3">
                {selected.definition.params.map((param) => (
                  <div key={param.name}>
                    <label className="mb-1 flex items-center gap-2 text-[11px] font-medium text-foreground">
                      <Mono>{param.name}</Mono>
                      <span className="text-[9px] uppercase text-muted-foreground">{param.type}</span>
                      {param.required && <span className="text-[9px] text-plane-mars">required</span>}
                    </label>
                    {param.type === 'text' || param.type === 'sql' ? (
                      <Textarea
                        value={inputs[param.name] ?? ''}
                        onChange={(e) => setInputs((prev) => ({ ...prev, [param.name]: e.target.value }))}
                        placeholder={param.description}
                        className={cn(
                          'border-border/70 bg-[var(--mk-input)] text-xs',
                          param.type === 'sql' && 'font-mono'
                        )}
                      />
                    ) : (
                      <Input
                        value={inputs[param.name] ?? ''}
                        onChange={(e) => setInputs((prev) => ({ ...prev, [param.name]: e.target.value }))}
                        placeholder={param.description}
                        className="border-border/70 bg-[var(--mk-input)] text-xs"
                      />
                    )}
                  </div>
                ))}
                <Button onClick={() => void run()} disabled={running} className="gap-2">
                  {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  Run skill
                </Button>
              </div>
            </Section>

            {output && (
              <Section title="Skill output" plane={selected.plane}>
                <div className="makos-md rounded-xl border border-border/60 bg-[var(--mk-raised)] px-4 py-3">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{output}</ReactMarkdown>
                </div>
              </Section>
            )}
          </div>
        ) : (
          <Section title="Skill detail" plane="core">
            <EmptyState glyph="⚡" title="Select a skill" hint="Skills are prompted pipelines with validated parameters." />
          </Section>
        )}
      </div>
        </>
      )}
    </div>
  );
}
