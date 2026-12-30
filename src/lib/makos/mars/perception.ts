// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mars/perception.ts — Visual perception (Action Plane).
// the action-plane / Claude-Computer-Use DNA: feed screenshots or UI images to the
// vision model, extract interface elements with bounding descriptions,
// infer the system's suggested next actions (click targets, typing, flows).
// ═══════════════════════════════════════════════════════════════════════════

import ZAI from 'z-ai-web-dev-sdk';
import { llmProxy, extractJson } from '../core/llm-proxy';
import type { PerceptionResult } from '../core/types';

const globalForZai = globalThis as unknown as { __makosZai?: ZAI };
async function getZai(): Promise<ZAI> {
  if (!globalForZai.__makosZai) globalForZai.__makosZai = await ZAI.create();
  return globalForZai.__makosZai;
}

const PERCEPTION_PROMPT = `You are MAKOS's visual perception module — a desktop/GUI understanding engine (computer-use agent).

Analyze the provided screenshot/interface image and respond in JSON:
{
  "description": "2-3 sentence description of what is on screen and the app state",
  "elements": [
    { "kind": "button|input|menu|link|tab|icon|text|window|chart", "label": "visible label or purpose", "confidence": 0.0-1.0, "action": "suggested interaction e.g. click, type into" }
  ],
  "suggestedActions": ["action 1 the user could take next", "action 2"],
  "text": "any significant visible text transcribed"
}

Rules: up to 12 elements, order by importance, confidences must be calibrated, respond with JSON ONLY.`;

/**
 * Analyze an interface image (base64) — the perception half of the
 * perception-action loop. Falls back gracefully when the VLM returns prose.
 */
export async function perceiveImage(args: {
  base64: string;
  mimeType?: string;
  question?: string;
  threadId?: string;
}): Promise<PerceptionResult> {
  const zai = await getZai();
  const dataUrl = args.base64.startsWith('data:')
    ? args.base64
    : `data:${args.mimeType ?? 'image/png'};base64,${args.base64}`;

  const response = await zai.chat.completions.createVision({
    model: 'glm-4.5v',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: args.question ? `${PERCEPTION_PROMPT}\n\nUser question: ${args.question}` : PERCEPTION_PROMPT },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
    thinking: { type: 'disabled' },
  });

  const raw: string = response?.choices?.[0]?.message?.content ?? '';
  const parsed = extractJson<PerceptionResult>(raw);
  if (parsed && Array.isArray(parsed.elements)) {
    return {
      description: parsed.description ?? '',
      elements: (parsed.elements ?? []).slice(0, 12),
      suggestedActions: parsed.suggestedActions ?? [],
      text: parsed.text,
    };
  }
  // Prose fallback — still useful, wrapped into the shape
  return {
    description: raw.slice(0, 800) || 'No description produced.',
    elements: [],
    suggestedActions: [],
  };
}

/**
 * Action planning on top of perception: given a goal and a perceived state,
 * decide the next concrete action (the perception-action loop's action half).
 */
export async function planNextAction(args: {
  goal: string;
  perception: PerceptionResult;
  threadId?: string;
}): Promise<{ action: string; reasoning: string }> {
  const response = await llmProxy.completeJson<{ action: string; reasoning: string }>({
    plane: 'mars',
    threadId: args.threadId,
    temperature: 0.3,
    messages: [
      {
        role: 'system',
        content:
          'You are a desktop automation planner. Given a goal and the current perceived screen state, decide the single next action. Respond as {"action": "...", "reasoning": "..."} where action is a concrete UI operation (click X, type Y, scroll, wait, done).',
      },
      {
        role: 'user',
        content: `Goal: ${args.goal}\n\nPerceived state: ${JSON.stringify(
          {
            description: args.perception.description,
            elements: args.perception.elements.slice(0, 8),
          },
          null,
          1
        )}`,
      },
    ],
  });
  return response.data;
}
