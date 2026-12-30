import ZAI from 'z-ai-web-dev-sdk';
import * as fs from 'node:fs';

async function main() {
  const imagePaths = process.argv.slice(2);
  if (imagePaths.length === 0) {
    console.error('usage: tsx scripts/vlm-check.ts <image.png> [more.png...]');
    process.exit(1);
  }
  const zai = await ZAI.create();
  for (const p of imagePaths) {
    const b64 = fs.readFileSync(p).toString('base64');
    try {
      const res = await zai.chat.completions.createVision({
        model: process.env.VLM_MODEL || 'glm-4.5v',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text:
                  'You are a strict UI design reviewer. Describe this screenshot factually in under 120 words: what surface is shown, overall visual quality, any broken styling (unreadable text, white-on-white, black-on-black, overlapping elements, empty areas, misaligned layout), and whether dark/light theme renders correctly. End with VERDICT: PASS or FIX plus one reason.',
              },
              { type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } },
            ],
          },
        ],
        thinking: { type: 'disabled' },
      });
      const text = res?.choices?.[0]?.message?.content;
      console.log(`\n═══ ${p} ═══`);
      console.log(typeof text === 'string' ? text : '(no content)');
    } catch (err) {
      console.log(`\n═══ ${p} ═══ VLM ERROR: ${err instanceof Error ? err.message : err}`);
    }
  }
}
main();
