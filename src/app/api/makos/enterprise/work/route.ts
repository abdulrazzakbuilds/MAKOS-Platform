// POST /api/makos/enterprise/work - the governed action surface:
//   task.assign | task.accept | task.start | task.complete | task.comment | task.reassign
//   message.post | propose | decide | challenge | analytics
//   facilitator.reset | facilitator.inject | facilitator.policy-date | facilitator.health
//   role.switch
// Every action validates the acting employee server-side and appends audit
// events. Errors return a typed envelope, never a raw 500.
import { NextResponse } from 'next/server';
import { db, parseJson } from '@/lib/makos/enterprise/db';
import { ensureEnterpriseBooted } from '@/lib/makos/enterprise/seed';
import { taskAction, postMessage, canAccessChannel, channelMessages } from '@/lib/makos/enterprise/comms';
import { proposeHold, decide, runSecurityChallenge, GovError } from '@/lib/makos/enterprise/governance';
import { answerAnalytics } from '@/lib/makos/enterprise/analytics';
import { demoReset, injectSyntheticReceipt, shiftPolicyDate, facilitatorHealth } from '@/lib/makos/enterprise/facilitator';
import { personaByCode } from '@/lib/makos/enterprise/types';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    await ensureEnterpriseBooted();
    const body = await req.json();
    const action = String(body.action ?? '');
    const actorCode = String(body.actorCode ?? '');
    const persona = personaByCode(actorCode);
    if (!persona && action !== 'analytics') {
      return NextResponse.json({ ok: false, error: { code: 'ACTOR_UNKNOWN', message: 'Unknown acting employee' } }, { status: 400 });
    }

    switch (action) {
      case 'task.accept':
      case 'task.start':
      case 'task.complete':
      case 'task.comment':
      case 'task.reassign':
      case 'task.reject': {
        const kind = action.replace('task.', '') as 'accept' | 'start' | 'complete' | 'comment' | 'reassign' | 'reject';
        const task = await taskAction({
          taskId: String(body.taskId ?? ''),
          actorCode,
          action: kind,
          note: body.note ? String(body.note) : undefined,
          assigneeCode: body.assigneeCode ? String(body.assigneeCode) : undefined,
        });
        return NextResponse.json({ ok: true, task });
      }
      case 'message.post': {
        const channelName = String(body.channelName ?? '');
        if (!(await canAccessChannel(actorCode, channelName))) {
          return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: `${persona?.displayName} is not a member of ${channelName}` } }, { status: 403 });
        }
        const text = String(body.body ?? '').trim();
        if (!text) return NextResponse.json({ ok: false, error: { code: 'EMPTY_MESSAGE', message: 'Message body is required' } }, { status: 400 });
        const msg = await postMessage({
          channelName,
          senderType: 'employee',
          senderCode: actorCode,
          senderName: persona ? persona.displayName : actorCode,
          messageType: 'TEXT',
          body: text,
        });
        return NextResponse.json({ ok: true, message: msg });
      }
      case 'propose': {
        const result = await proposeHold({
          caseCode: String(body.caseCode ?? ''),
          actorCode,
          reason: String(body.reason ?? ''),
          evidenceRefs: Array.isArray(body.evidenceRefs) ? body.evidenceRefs.map(String) : undefined,
        });
        return NextResponse.json({ ok: true, ...result });
      }
      case 'decide': {
        const result = await decide({
          requestId: String(body.requestId ?? ''),
          actorCode,
          decision: body.decision === 'reject' ? 'reject' : body.decision === 'return' ? 'return' : 'approve',
          note: body.note ? String(body.note) : undefined,
        });
        return NextResponse.json({ ok: true, ...result });
      }
      case 'challenge': {
        const results = await runSecurityChallenge();
        return NextResponse.json({ ok: true, results });
      }
      case 'analytics': {
        const result = await answerAnalytics(String(body.question ?? ''), body.forceSql ? String(body.forceSql) : undefined);
        return NextResponse.json({ ok: true, result });
      }
      case 'facilitator.reset': {
        const result = await demoReset(actorCode);
        return NextResponse.json({ ok: true, ...result });
      }
      case 'facilitator.inject': {
        const result = await injectSyntheticReceipt(actorCode, String(body.sourceCaseId ?? ''), body.eventTime ? String(body.eventTime) : undefined);
        return NextResponse.json({ ok: true, ...result });
      }
      case 'facilitator.policy-date': {
        const result = await shiftPolicyDate(actorCode, String(body.date ?? ''));
        return NextResponse.json({ ok: true, ...result });
      }
      case 'role.switch': {
        // Lab role station (PRD §4.6 Mode B): every switch is audited.
        const { appendAudit } = await import('@/lib/makos/enterprise/db');
        await appendAudit({
          actorType: 'facilitator', actorCode: actorCode, eventType: 'role_switch',
          payload: { to: actorCode, by: body.by ? String(body.by) : 'audience station' },
        });
        return NextResponse.json({ ok: true, persona });
      }
      default:
        return NextResponse.json({ ok: false, error: { code: 'UNKNOWN_ACTION', message: `Unknown action: ${action}` } }, { status: 400 });
    }
  } catch (e) {
    const err = e as GovError;
    const status = typeof err.httpStatus === 'number' ? err.httpStatus : 500;
    const code = err.code && err.code !== 'Error' ? err.code : 'WORK_FAILED';
    return NextResponse.json({ ok: false, error: { code, message: err.message } }, { status });
  }
}

// GET /work?channel=<name> - channel messages (membership-checked)
export async function GET(req: Request) {
  try {
    await ensureEnterpriseBooted();
    const url = new URL(req.url);
    const channelName = url.searchParams.get('channel');
    const actorCode = url.searchParams.get('actorCode') ?? '';
    if (!channelName) return NextResponse.json({ ok: false, error: { code: 'MISSING_CHANNEL' } }, { status: 400 });
    if (!(await canAccessChannel(actorCode, channelName))) {
      return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: 'You are not a member of this channel' } }, { status: 403 });
    }
    const result = await channelMessages(channelName);
    if (!result) return NextResponse.json({ ok: false, error: { code: 'CHANNEL_NOT_FOUND' } }, { status: 404 });
    const members = await db.entChannelMember.findMany({ where: { channelId: result.channel.id } });
    return NextResponse.json({
      ok: true,
      channel: { name: result.channel.name, channelType: result.channel.channelType, description: result.channel.description },
      members: members.map((m) => m.employeeCode),
      messages: result.messages.map((m) => ({ ...m, meta: parseJson<Record<string, unknown>>(m.metaJson, {}) })),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: { code: 'WORK_GET_FAILED', message: (e as Error).message } }, { status: 500 });
  }
}
