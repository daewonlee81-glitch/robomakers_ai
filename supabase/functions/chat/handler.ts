// POST /functions/v1/chat — gate, moderate, stream Claude's answer as SSE, record usage.
// All I/O is injected (HandlerDeps) so the whole flow is testable without network.
import type { CallOpts, Msg, StreamOpts } from '../_shared/anthropic.ts';
import type { Db, GateFeature, MessageInsert } from '../_shared/db.ts';
import { costUsd } from '../_shared/cost.ts';
import { buildHistory, type HistMsg, needsSummary } from '../_shared/history.ts';
import { type InventionData, STEP_IDS, type StepId } from '../_shared/invent_steps.ts';
import { kstMonth } from '../_shared/kst.ts';
import { effectiveLimit, gate } from '../_shared/limits.ts';
import { maskPII } from '../_shared/pii.ts';
import { inventContextPart, inventStudentPart, inventUserMessage, systemPrompt } from '../_shared/prompts.ts';
import type { Settings, Usage } from '../_shared/types.ts';

type Stopped = 'end' | 'max_tokens' | 'aborted' | 'error';
type StreamResult = { text: string; usage: Usage; stopped: Stopped };

export type HandlerDeps = {
  db: Db;
  /** Never throws once text has started; throws on a non-2xx before any text. */
  streamMessage: (o: StreamOpts) => Promise<StreamResult>;
  callMessage: (o: CallOpts) => Promise<{ text: string; usage: Usage }>;
  /** May throw (network / API). */
  moderate: (text: string, model: string) => Promise<{ flag: boolean; reason: string; usage: Usage }>;
  /** false (or a throw) = not delivered. */
  notify: (text: string) => Promise<boolean | void>;
  now: () => Date;
  /** Keeps the worker alive for post-response bookkeeping (EdgeRuntime.waitUntil). */
  waitUntil: (p: Promise<unknown>) => void;
  /** Abort the upstream call if no text arrives within this many ms (default 60 s). */
  firstTextTimeoutMs?: number;
};

const ALLOWED_ORIGINS = new Set(['https://ai.robomakers.co.kr', 'http://localhost:8888']);
const FEATURES: readonly GateFeature[] = ['invent', 'robot_chat', 'robot_code'];
const MAX_TOKENS: Record<GateFeature, number> = { invent: 1500, robot_chat: 1500, robot_code: 4000 };
const FEATURE_LABEL: Record<GateFeature, string> = {
  invent: '발명 노트',
  robot_chat: '로봇 질문',
  robot_code: '로봇 코드',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITLE_CHARS = 30;
const RECENT = 10;
const SUMMARY_MSG_CHARS = 1500;
const SUMMARY_MAX_MSGS = 40;
const SUMMARY_MAX_CHARS = 30_000;
const HISTORY_MAX_CHARS = 24_000;
const FIRST_TEXT_TIMEOUT_MS = 60_000;

const MSG = {
  auth: '다시 로그인해 주세요.',
  not_active: '지금은 사용할 수 없어요. 강사님께 물어보세요.',
  no_consent: '보호자 동의가 확인되면 쓸 수 있어요. 강사님께 물어보세요.',
  bad_request: '요청을 알아듣지 못했어요. 새로고침한 뒤 다시 해 볼까요?',
  not_found: '찾을 수 없어요. 새로고침한 뒤 다시 해 볼까요?',
  blocked: '이 내용은 도와줄 수 없어요. 궁금한 점은 강사님께 물어보세요.',
  server: '잠시 문제가 생겼어요. 다시 해 볼까요?',
  cut: '답변이 끊겼어요. 다시 해 볼까요?',
  method: '허용되지 않는 요청이에요.',
};

const SUMMARY_SYSTEM =
  `너는 학생과 AI 도우미의 대화를 요약하는 도우미야. 아래 대화(와 이전 요약)를 읽고, 다음 대화에서 이어서 도울 수 있도록 한국어로 10줄 이내로 요약해.
- 학생이 만드는 로봇·프로젝트, 쓰는 장비와 언어, 해결한 문제, 아직 남은 문제를 적어.
- 이름·학교·연락처 같은 개인정보는 적지 마.
- 요약만 쓰고 다른 말은 쓰지 마.`;

type ChatReq =
  | { feature: 'invent'; inventionId: string; stepId: StepId }
  | { feature: 'robot_chat' | 'robot_code'; conversationId: string | null; text: string };

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { Vary: 'Origin' };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'authorization, apikey, content-type, x-client-info';
    h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function parseBody(raw: unknown): ChatReq | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (b.feature === 'invent') {
    if (typeof b.inventionId !== 'string' || !UUID_RE.test(b.inventionId)) return null;
    if (typeof b.stepId !== 'string' || !(STEP_IDS as string[]).includes(b.stepId)) return null;
    return { feature: 'invent', inventionId: b.inventionId, stepId: b.stepId as StepId };
  }
  if (b.feature === 'robot_chat' || b.feature === 'robot_code') {
    if (typeof b.text !== 'string' || !b.text.trim()) return null;
    let conversationId: string | null = null;
    if (b.conversationId !== undefined && b.conversationId !== null) {
      if (typeof b.conversationId !== 'string' || !UUID_RE.test(b.conversationId)) return null;
      conversationId = b.conversationId;
    }
    return { feature: b.feature, conversationId, text: b.text };
  }
  return null;
}

/** Deep copy of the invention data with every string PII-masked. */
function maskData<T>(v: T): T {
  if (typeof v === 'string') return maskPII(v).text as T;
  if (Array.isArray(v)) return v.map(maskData) as T;
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskData(x)])) as T;
  }
  return v;
}

function tokens(usage: Usage) {
  return {
    input_tokens: usage.input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
    cache_write_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_read_tokens: usage.cache_read_input_tokens ?? 0,
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const chars = (msgs: HistMsg[]) => msgs.reduce((n, m) => n + m.content.length, 0);

/** buildHistory, dropping the oldest messages until the whole history (incl. summary) fits. */
function cappedHistory(summary: string | null, recent: HistMsg[], text: string): HistMsg[] {
  let r = recent;
  let msgs = buildHistory(summary, r, text);
  while (r.length && chars(msgs) > HISTORY_MAX_CHARS) {
    r = r.slice(1);
    msgs = buildHistory(summary, r, text);
  }
  return msgs;
}

const short = (s: string, n = 120) => ([...s].length > n ? [...s].slice(0, n).join('') + '…' : s);

export const EXCERPT_CHARS = 80;
/** Teacher alert excerpt: PII-masked, whitespace collapsed, at most `n` characters (… included). */
export function excerpt(text: string, n = EXCERPT_CHARS): string {
  const t = maskPII(text).text.replace(/\s+/g, ' ').trim();
  const chars = [...t];
  return chars.length > n ? chars.slice(0, n - 1).join('') + '…' : t;
}

function warn(what: string, e: unknown) {
  console.warn(`chat: ${what}: ${(e as Error)?.message ?? e}`);
}

export function createHandler(deps: HandlerDeps): (req: Request) => Promise<Response> {
  const { db } = deps;

  async function recordInternal(
    base: Pick<MessageInsert, 'student_id' | 'conversation_id' | 'invention_id' | 'step_id'>,
    feature: 'moderation' | 'summary',
    content: string,
    model: string,
    usage: Usage,
  ) {
    await db.insertMessage({
      ...base,
      feature,
      role: 'internal',
      content,
      model,
      ...tokens(usage),
      cost_usd: costUsd('haiku', usage),
    });
  }

  async function budgetCheck(settings: Settings) {
    const month = kstMonth(deps.now());
    if (settings.budget_alert_sent_month === month) return;
    const cost = await db.costThisMonth();
    if (cost < settings.monthly_budget_usd * 0.8) return;
    if (!(await db.claimBudgetAlert(month))) return;
    let sent = false;
    try {
      sent = (await deps.notify(
        `[로보메이커스 AI] 이번 달(${month}) AI 사용액이 $${cost.toFixed(2)}로 월 예산 $${settings.monthly_budget_usd}의 80%를 넘었어요.`,
      )) !== false;
    } catch (e) {
      warn('budget notify', e);
    }
    // not delivered: give the claim back so a later request tries again
    if (!sent) await db.releaseBudgetAlert(month, settings.budget_alert_sent_month);
  }

  async function handlePost(req: Request, cors: Record<string, string>): Promise<Response> {
    // 1. who is asking (JWT verified by the gateway and again by the auth server)
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '');
    if (!m) return json(401, { error: 'auth', message: MSG.auth }, cors);
    const uid = await db.userIdFromJwt(m[1].trim());
    if (!uid) return json(401, { error: 'auth', message: MSG.auth }, cors);

    // 2. account state, read fresh on every request (Review Focus 5)
    const student = await db.getStudent(uid);
    if (!student || !student.active) return json(403, { error: 'not_active', message: MSG.not_active }, cors);
    if (!student.consent_on) return json(403, { error: 'no_consent', message: MSG.no_consent }, cors);

    // 3. request body
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return json(400, { error: 'bad_request', message: MSG.bad_request }, cors);
    }
    const body = parseBody(raw);
    if (!body) return json(400, { error: 'bad_request', message: MSG.bad_request }, cors);
    const feature = body.feature;

    // 4. input text (invent: what the server has saved, never what the page sent) + PII masking
    let inputChars: number;
    let storedText: string; // masked; goes to messages.content
    let moderationText: string; // masked; everything student-written that is sent to Claude
    let flaggedText: string; // masked; stored on a blocked input row so the teacher sees what was checked
    let inventData: InventionData | null = null;
    let conv: { id: string; summary: string | null; summarized_upto: number } | null = null;
    if (body.feature === 'invent') {
      const inv = await db.getInvention(body.inventionId, uid);
      if (!inv) return json(404, { error: 'not_found', message: MSG.not_found }, cors);
      // student-controlled jsonb: anything but an object counts as empty
      const rawData = (isObject(inv.data) ? inv.data : {}) as unknown as InventionData;
      inventData = maskData(rawData);
      // gate on everything student-written that goes out: the step part + the (clipped) title/idea context
      inputChars = inventStudentPart(body.stepId, rawData).length + inventContextPart(body.stepId, rawData).length;
      storedText = inventStudentPart(body.stepId, inventData);
      const context = inventContextPart(body.stepId, inventData);
      moderationText = [context, storedText].filter(Boolean).join('\n\n');
      flaggedText = [storedText, context && `[작품 맥락]\n${context}`].filter(Boolean).join('\n\n');
    } else {
      if (body.conversationId) {
        conv = await db.getConversation(body.conversationId, uid);
        if (!conv) return json(404, { error: 'not_found', message: MSG.not_found }, cors);
      }
      inputChars = body.text.length;
      storedText = maskPII(body.text).text;
      moderationText = storedText;
      flaggedText = storedText;
    }

    // 5. gate: length, hours, budget, daily limit
    const settings = await db.getSettings();
    const [usedToday, monthCost] = await Promise.all([db.usageToday(uid, feature), db.costThisMonth()]);
    const g = gate({
      now: deps.now(),
      feature,
      usedToday,
      monthCost,
      inputChars,
      settings,
      studentLimits: student.daily_limits,
    });
    if (!g.ok) return json(429, { error: g.code, message: g.message }, cors);
    const tier = g.model;

    const haiku = settings.models.haiku;
    const model = settings.models[tier];
    const inventionId = body.feature === 'invent' ? body.inventionId : null;
    const stepId = body.feature === 'invent' ? body.stepId : null;
    const base = () => ({
      student_id: uid,
      conversation_id: conv?.id ?? null,
      invention_id: inventionId,
      step_id: stepId,
    });

    // 6. input moderation. A failed check is fail-open; a DB error after a flag is a 500 (never sent on).
    let verdict: { flag: boolean; reason: string; usage: Usage } | null = null;
    try {
      verdict = await deps.moderate(moderationText, haiku);
    } catch (e) {
      warn('input moderation failed (continuing)', e);
    }
    if (verdict) {
      const v = verdict;
      await recordInternal(base(), 'moderation', short(`input: ${v.flag ? `flag ${v.reason}` : 'ok'}`), haiku, v.usage)
        .catch((e) => warn('record input moderation', e));
      if (v.flag) {
        const userId = await db.insertMessage({ ...base(), feature, role: 'user', content: flaggedText, blocked: true });
        await db.insertFlag({ student_id: uid, message_id: userId, direction: 'input', reason: v.reason || 'flag' });
        deps.waitUntil(
          (async () => {
            await deps.notify(
              `[로보메이커스 AI] 입력 차단\n학생: ${student.code}\n기능: ${FEATURE_LABEL[feature]}\n이유: ${short(v.reason || '-')}\n내용: ${excerpt(flaggedText)}`,
            ).catch((e) => warn('notify', e));
            await budgetCheck(settings).catch((e) => warn('budget', e));
          })(),
        );
        return json(422, { error: 'blocked', message: MSG.blocked }, cors);
      }
    }

    // 7. prompt
    let messages: Msg[];
    let createdConvId: string | null = null;
    if (body.feature === 'invent') {
      messages = [{ role: 'user', content: inventUserMessage(body.stepId, inventData!) }];
    } else {
      let recent: HistMsg[] = [];
      if (!conv) {
        const id = await db.createConversation(uid, [...storedText.trim()].slice(0, TITLE_CHARS).join(''));
        conv = { id, summary: null, summarized_upto: 0 };
        createdConvId = id;
      } else {
        recent = await db.recentMessages(conv.id, RECENT);
      }
      messages = cappedHistory(conv.summary, recent, storedText);
    }
    const system = systemPrompt(feature, student.grade_group ?? 'elem');

    // 7b. count the request now, before calling Claude (R12): a parallel request sees it at its gate.
    //     Released (blocked=true) if Claude fails before producing any text.
    let userRowId: number;
    try {
      userRowId = await db.insertMessage({ ...base(), feature, role: 'user', content: storedText });
    } catch (e) {
      if (createdConvId) await db.deleteConversation(createdConvId).catch((e2) => warn('delete empty conversation', e2));
      throw e; // → 500, Claude not called
    }
    const release = async () => {
      await db.markBlocked(userRowId).catch((e) => warn('release user row', e));
      if (createdConvId) await db.deleteConversation(createdConvId).catch((e) => warn('delete empty conversation', e));
    };

    // 8. stream to the page; keep consuming even if the page goes away (Review Focus 2)
    const enc = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    let clientGone = false;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
      cancel() {
        clientGone = true;
      },
    });
    const send = (ev: unknown) => {
      if (clientGone) return;
      try {
        ctrl.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`));
      } catch {
        clientGone = true;
      }
    };
    const close = () => {
      if (clientGone) return;
      try {
        ctrl.close();
      } catch { /* already gone */ }
    };

    const finish = async (r: StreamResult) => {
      const ok = r.stopped === 'end' || r.stopped === 'max_tokens';
      // a. billed answer (the counted user row was written before the call). An empty answer is stored
      //    blocked so it never enters the history (empty turns are rejected by the API) but keeps its cost.
      let assistantId: number | null = null;
      const t = tokens(r.usage);
      const anyUsage = t.input_tokens + t.output_tokens + t.cache_write_tokens + t.cache_read_tokens > 0;
      if (r.text || anyUsage) {
        const insertAssistant = () =>
          db.insertMessage({
            ...base(),
            feature,
            role: 'assistant',
            content: r.text,
            model,
            ...t,
            cost_usd: costUsd(tier, r.usage),
            blocked: !r.text.trim(),
          });
        try {
          assistantId = await insertAssistant();
        } catch (e) {
          warn('record answer (retrying)', e);
          try {
            assistantId = await insertAssistant();
          } catch (e2) {
            warn('record answer', e2);
          }
        }
      }

      // b. tell the page
      if (ok && assistantId !== null) {
        let remaining: Record<GateFeature, number> | null = null;
        try {
          const used = await Promise.all(FEATURES.map((f) => db.usageToday(uid, f)));
          remaining = Object.fromEntries(
            FEATURES.map((f, i) => [f, Math.max(0, effectiveLimit(f, settings, student.daily_limits) - used[i])]),
          ) as Record<GateFeature, number>;
        } catch (e) {
          warn('remaining', e);
        }
        send({
          type: 'done',
          model,
          messageId: String(assistantId),
          conversationId: conv?.id ?? null,
          ...(remaining ? { remaining } : {}),
        });
      } else {
        send({ type: 'error', error: 'server', message: MSG.cut });
      }
      close();

      // c. output moderation
      let outFlag = false;
      if (r.text.trim()) {
        let v: { flag: boolean; reason: string; usage: Usage } | null = null;
        try {
          v = await deps.moderate(r.text, haiku);
        } catch (e) {
          warn('output moderation', e);
        }
        if (v) {
          outFlag = v.flag;
          await recordInternal(base(), 'moderation', short(`output: ${v.flag ? `flag ${v.reason}` : 'ok'}`), haiku, v.usage)
            .catch((e) => warn('record output moderation', e));
          if (v.flag) {
            await db.insertFlag({ student_id: uid, message_id: assistantId, direction: 'output', reason: v.reason || 'flag' })
              .catch((e) => warn('output flag', e));
            await Promise.resolve(deps.notify(
              `[로보메이커스 AI] 답변 검사에 걸림 (학생 화면에는 이미 보임)\n학생: ${student.code}\n기능: ${FEATURE_LABEL[feature]}\n이유: ${short(v.reason || '-')}\n내용: ${excerpt(r.text)}`,
            )).catch((e) => warn('notify', e));
          }
        }
      }

      // d. invent feedback → inventions.ai[stepId] (data / updated_at untouched)
      if (inventionId && stepId && ok && r.text.trim() && !outFlag) {
        try {
          await db.setInventionAi(inventionId, stepId, r.text);
        } catch (e) {
          warn('save ai feedback', e);
        }
      }

      // e. conversation summary
      if (conv) {
        try {
          const count = await db.countMessages(conv.id);
          if (needsSummary(count, conv.summarized_upto)) {
            const msgs = await db.messagesFrom(conv.id, conv.summarized_upto);
            // newest SUMMARY_MAX_MSGS messages, oldest dropped until the transcript fits SUMMARY_MAX_CHARS
            const lines = msgs.slice(-SUMMARY_MAX_MSGS)
              .map((x) => `${x.role === 'user' ? '학생' : 'AI'}: ${short(x.content, SUMMARY_MSG_CHARS)}`);
            let size = lines.reduce((n, l) => n + l.length + 1, 0);
            while (lines.length > 1 && size > SUMMARY_MAX_CHARS) size -= lines.shift()!.length + 1;
            const transcript = lines.join('\n');
            const prompt = `${conv.summary ? `이전 요약:\n${conv.summary}\n\n` : ''}새 대화:\n${transcript}`;
            const s = await deps.callMessage({
              model: haiku,
              system: SUMMARY_SYSTEM,
              messages: [{ role: 'user', content: prompt }],
              max_tokens: 600,
            });
            await recordInternal(base(), 'summary', short(s.text, 300), haiku, s.usage);
            if (s.text.trim()) await db.updateConversationSummary(conv.id, s.text.trim(), conv.summarized_upto + msgs.length);
          }
        } catch (e) {
          warn('summary', e);
        }
      }

      // f. monthly budget alert (once per KST month)
      try {
        await budgetCheck(settings);
      } catch (e) {
        warn('budget', e);
      }
    };

    let sentText = '';
    // time-to-first-text guard: abort the upstream call (→ 502 path) if nothing arrives in time
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => ac.abort(), deps.firstTextTimeoutMs ?? FIRST_TEXT_TIMEOUT_MS);
    const clearTimer = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    let readyResolve!: () => void;
    const ready = new Promise<void>((r) => (readyResolve = r));
    type Outcome = { ok: true; r: StreamResult } | { ok: false; e: unknown };
    let settled: Outcome | null = null;
    const outcome: Promise<Outcome> = (async () => {
      try {
        const r = await deps.streamMessage({
          model,
          system,
          messages,
          max_tokens: MAX_TOKENS[feature],
          signal: ac.signal,
          onText: (t) => {
            clearTimer();
            sentText += t;
            send({ type: 'delta', text: t });
            readyResolve();
          },
        });
        return { ok: true as const, r };
      } catch (e) {
        return { ok: false as const, e };
      }
    })().then((o) => {
      clearTimer();
      settled = o;
      readyResolve();
      return o;
    });

    // Wait for the first text (or the end) so an upstream error can still be a JSON 502.
    await ready;
    const early = settled as Outcome | null;
    if (!sentText && early) {
      if (!early.ok) {
        warn('anthropic failed before any text', early.e);
        clientGone = true;
        deps.waitUntil(release());
        return json(502, { error: 'server', message: MSG.server }, cors);
      }
      if (!early.r.text && (early.r.stopped === 'aborted' || early.r.stopped === 'error')) {
        clientGone = true;
        const r = early.r;
        deps.waitUntil((async () => {
          await db.markBlocked(userRowId).catch((e) => warn('release user row', e));
          await finish(r); // records whatever usage was received
          if (createdConvId) await db.deleteConversation(createdConvId).catch((e) => warn('delete empty conversation', e));
        })());
        return json(502, { error: 'server', message: MSG.server }, cors);
      }
    }

    deps.waitUntil(
      outcome.then((o) =>
        finish(o.ok ? o.r : { text: sentText, usage: { input_tokens: 0, output_tokens: 0 }, stopped: 'error' })
      ).catch((e) => warn('finish', e)),
    );

    return new Response(stream, {
      status: 200,
      headers: {
        ...cors,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  }

  return async (req: Request) => {
    const cors = corsHeaders(req.headers.get('origin'));
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json(405, { error: 'method', message: MSG.method }, cors);
    try {
      return await handlePost(req, cors);
    } catch (e) {
      console.error(`chat: unexpected: ${(e as Error)?.stack ?? e}`);
      return json(500, { error: 'server', message: MSG.server }, cors);
    }
  };
}
