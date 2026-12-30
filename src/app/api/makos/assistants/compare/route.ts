// MAKOS assistants/compare - A/B prompt comparison for the Atelier.
// Runs the SAME test message through two arbitrary assistant configs
// (system prompt + model + temperature) in parallel and returns both
// replies with latency/token telemetry. Configs are passed inline so
// unsaved drafts can be compared before committing.
import { NextRequest } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { llmProxy } from '@/lib/makos/core/llm-proxy';
import { audit } from '@/lib/makos/core/security';
import type { LlmMessage } from '@/lib/makos/core/types';

interface CompareConfig {
  systemPrompt?: string;
  model?: string;
  temperature?: number;
}

async function runLane(message: string, cfg: CompareConfig) {
  const messages: LlmMessage[] = [];
  const system = (cfg.systemPrompt ?? '').trim();
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: message });

  const result = await llmProxy.complete({
    messages,
    model: cfg.model,
    temperature: typeof cfg.temperature === 'number' ? cfg.temperature : undefined,
    plane: 'core',
  });

  return {
    reply: result.content,
    durationMs: result.latencyMs,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
    model: result.model,
    fallbackUsed: result.fallbackUsed,
    systemPromptChars: system.length,
  };
}

export async function POST(req: NextRequest) {
  const body = await readJson<{
    message?: string;
    configA?: CompareConfig;
    configB?: CompareConfig;
  }>(req);

  return withMakos(req, async (ctx) => {
    const message = (body.message ?? '').trim();
    if (!message) throw new Error('Message is required.');
    if (message.length > 4000) throw new Error('Message too long (max 4000 chars).');
    if (!body.configA || !body.configB) {
      throw new Error('Both configA and configB are required.');
    }

    const t0 = Date.now();
    const [a, b] = await Promise.all([
      runLane(message, body.configA),
      runLane(message, body.configB),
    ]);

    await audit({
      workspaceId: ctx.workspaceId,
      plane: 'core',
      action: 'assistant.compare',
      resourceType: 'assistant',
      status: 'ok',
      details: {
        durationMs: Date.now() - t0,
        aTokens: a.promptTokens + a.completionTokens,
        bTokens: b.promptTokens + b.completionTokens,
      },
    });

    return { a, b, totalDurationMs: Date.now() - t0 };
  });
}

export const dynamic = 'force-dynamic';
