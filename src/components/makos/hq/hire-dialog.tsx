'use client';

/**
 * hire-dialog.tsx — hire an AI employee from the adapter catalog.
 * "If it can receive a heartbeat, it's hired."
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import { Sparkles, UserPlus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BrandMark } from '../ui/brand-logos';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import type { HqAdapterMeta } from '@/lib/makos/hq/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function HireDialog({
  open,
  catalog,
  onClose,
  onHired,
}: {
  open: boolean;
  catalog: HqAdapterMeta[];
  onClose: () => void;
  onHired: () => void;
}) {
  const [adapterId, setAdapterId] = React.useState('zai');
  const [model, setModel] = React.useState('');
  const [name, setName] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [persona, setPersona] = React.useState('');
  const [budget, setBudget] = React.useState(10000);
  const [hiring, setHiring] = React.useState(false);

  const adapter = catalog.find((a) => a.id === adapterId) ?? catalog[0];
  const localFamily = adapterId === 'ollama' || adapterId === 'local-openai';
  React.useEffect(() => {
    setModel('');
  }, [adapterId]);

  React.useEffect(() => {
    if (open) {
      setAdapterId('zai');
      setName('');
      setTitle('');
      setPersona('');
      setBudget(10000);
    }
  }, [open]);

  if (!open || !adapter) return null;

  const hire = async () => {
    if (!name.trim()) {
      toast.error('Give the employee a name first.');
      return;
    }
    setHiring(true);
    try {
      await makos.hqHire({
        name: name.trim(),
        adapter: adapterId,
        title: title.trim() || undefined,
        persona: persona.trim() || undefined,
        budgetCents: budget,
        ...(model.trim() ? { model: model.trim() } : {}),
      });
      toast.success(`${name.trim()} joined the team`, {
        description: `${adapter.label} adapter — ${title.trim() || adapter.defaultTitle}.`,
      });
      onHired();
      onClose();
    } catch (err) {
      toast.error('Hire failed', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setHiring(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="relative z-10 flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--mk-panel-2)] shadow-2xl"
        role="dialog"
        aria-label="Hire an AI employee"
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <UserPlus className="h-4 w-4 text-amber-300" aria-hidden />
            <div>
              <div className="text-[14px] font-semibold text-zinc-100">Hire an AI employee</div>
              <div className="text-[11px] text-zinc-500">
                Pick an adapter, name them, set the role — they start working immediately.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
            aria-label="Close"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="makos-scroll flex-1 overflow-y-auto p-5">
          {/* adapter grid */}
          <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">
            Adapter
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {catalog.map((a) => {
              const selected = a.id === adapterId;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setAdapterId(a.id)}
                  className={cn(
                    'group relative flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-all',
                    selected
                      ? 'border-transparent bg-white/[0.05] shadow-lg'
                      : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12]'
                  )}
                  style={selected ? { boxShadow: `inset 0 0 0 1.5px ${a.color}, 0 8px 24px -12px ${a.color}55` } : undefined}
                >
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-lg"
                    style={{ background: `${a.color}1c` }}
                  >
                    <BrandMark brand={a.brand ?? 'custom'} size={16} />
                  </span>
                  <span className="text-[12px] font-medium text-zinc-100">{a.label}</span>
                  <span className="text-[10px] text-zinc-500">{a.vendor}</span>
                </button>
              );
            })}
          </div>

          <p className="mt-3 rounded-xl border border-white/[0.05] bg-white/[0.02] p-3 text-[12px] leading-relaxed text-zinc-400">
            {adapter.description}
          </p>

          {/* form */}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                Name
              </span>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Orion"
                className="h-9 border-white/[0.08] bg-white/[0.03] text-[13px]"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                Title
              </span>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={adapter.defaultTitle}
                className="h-9 border-white/[0.08] bg-white/[0.03] text-[13px]"
              />
            </label>
          </div>

          {(localFamily || adapterId === 'antigravity') && (
            <label className="mt-3 block">
              <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                Model {localFamily && <span className="normal-case tracking-normal text-fuchsia-300">(local runtime)</span>}
              </span>
              <Input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={localFamily ? 'e.g. gemma3:4b, llama3.2:3b, qwen2.5:7b' : adapter.model}
                className="h-9 border-white/[0.08] bg-white/[0.03] font-mono text-[12.5px]"
              />
              {localFamily && (
                <span className="mt-1 block text-[10px] leading-relaxed text-zinc-600">
                  Your Ollama / LM Studio / vLLM models run privately on your machine. Offline → the stitched Z.ai gateway carries the work.
                </span>
              )}
            </label>
          )}

          <label className="mt-3 block">
            <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
              Job description (persona)
            </span>
            <textarea
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              placeholder={adapter.defaultPersona}
              rows={3}
              className="makos-scroll w-full resize-none rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-[12.5px] text-zinc-200 placeholder:text-zinc-600 focus:border-white/[0.16] focus:outline-none"
            />
          </label>

          <label className="mt-3 block">
            <span className="mb-1.5 flex items-center justify-between text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
              <span>Monthly budget</span>
              <span className="text-amber-300">${(budget / 100).toFixed(0)}</span>
            </span>
            <input
              type="range"
              min={1000}
              max={100000}
              step={1000}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              className="w-full accent-amber-400"
            />
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/[0.06] px-5 py-3.5">
          <Button variant="ghost" size="sm" onClick={onClose} className="text-zinc-400">
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={hire}
            disabled={hiring}
            className="bg-amber-400 font-medium text-black hover:bg-amber-300"
          >
            <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            {hiring ? 'Signing the contract…' : 'Hire'}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
