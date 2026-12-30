// MAKOS chat/threads/[id]/export - Export a conversation as markdown
// (port of the knowledge-plane's `exportChatToFile` DNA).
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const thread = await db.thread.findUnique({
    where: { id },
    include: {
      messages: { orderBy: { createdAt: 'asc' } },
      workspace: { select: { name: true, slug: true } },
    },
  });
  if (!thread) {
    return NextResponse.json({ ok: false, error: 'Thread not found.' }, { status: 404 });
  }

  const lines: string[] = [
    `# ${thread.title}`,
    '',
    `> Exported from **MAKOS** · workspace **${thread.workspace.name}** · ${new Date().toISOString()}`,
    `> ${thread.messages.length} messages · one organism, four planes`,
    '',
    '---',
    '',
  ];

  for (const message of thread.messages) {
    if (message.role === 'user') {
      lines.push(`## 🜂 User`, '', message.content, '');
    } else if (message.role === 'assistant') {
      const planeTag = message.planeOrigin ? ` · via ${message.planeOrigin}` : '';
      lines.push(`## ✺ MAKOS${planeTag}`, '', message.content, '');
      const citations = safeParseArray(message.citations);
      if (citations.length > 0) {
        lines.push('<details><summary>Citations</summary>', '');
        for (const cite of citations) {
          lines.push(`- **[${cite.plane}]** ${cite.label}${cite.snippet ? ` - ${String(cite.snippet).slice(0, 160)}…` : ''}`);
        }
        lines.push('', '</details>', '');
      }
    }
  }

  const markdown = lines.join('\n');
  return new NextResponse(markdown, {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename="makos-thread-${thread.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40) || 'conversation'}.md"`,
    },
  });
}

function safeParseArray(json: string | null): Array<{ plane?: string; label?: string; snippet?: string }> {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const dynamic = 'force-dynamic';
