import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { createHandler, excerpt, type HandlerDeps } from './handler.ts';
import type { ConversationRow, Db, FlagInsert, GateFeature, MessageInsert, StudentRow } from '../_shared/db.ts';
import { DEFAULT_SETTINGS, type Settings, type Usage } from '../_shared/types.ts';
import type { CallOpts, StreamOpts } from '../_shared/anthropic.ts';
import { kstDay, kstMonth } from '../_shared/kst.ts';

// 2026-12-10 12:00 KST
const NOW = new Date('2026-12-10T03:00:00Z');
const STUDENT_ID = '11111111-1111-4111-8111-111111111111';
const INVENTION_ID = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'good-token';

type Row = MessageInsert & { id: number; created_at: Date };
type Conv = ConversationRow & { student_id: string; title: string };

class FakeDb implements Db {
  students = new Map<string, StudentRow>();
  settings: Settings = structuredClone(DEFAULT_SETTINGS);
  messages: Row[] = [];
  flags: FlagInsert[] = [];
  inventions = new Map<
    string,
    { student_id: string; data: Record<string, unknown>; ai: Record<string, string>; updated_at: string }
  >();
  conversations = new Map<string, Conv>();
  baseCost = 0; // cost already spent this month by others
  nextId = 1;
  convSeq = 0;

  constructor(private now: () => Date) {
    this.students.set(STUDENT_ID, {
      id: STUDENT_ID,
      code: 'TEST-01',
      grade_group: 'elem',
      role: 'student',
      active: true,
      consent_on: '2026-12-01',
      daily_limits: null,
    });
  }
  userIdFromJwt(jwt: string) {
    return Promise.resolve(jwt === TOKEN ? STUDENT_ID : null);
  }
  getStudent(id: string) {
    return Promise.resolve(this.students.get(id) ?? null);
  }
  getSettings() {
    return Promise.resolve(structuredClone(this.settings));
  }
  usageToday(studentId: string, feature: GateFeature) {
    const day = kstDay(this.now());
    return Promise.resolve(
      this.messages.filter((m) =>
        m.student_id === studentId && m.feature === feature && m.role === 'user' && !m.blocked &&
        kstDay(m.created_at) === day
      ).length,
    );
  }
  costThisMonth() {
    return Promise.resolve(this.baseCost + this.messages.reduce((s, m) => s + (m.cost_usd ?? 0), 0));
  }
  getInvention(id: string, studentId: string) {
    const inv = this.inventions.get(id);
    return Promise.resolve(inv && inv.student_id === studentId ? { id, data: structuredClone(inv.data) } : null);
  }
  setInventionAi(id: string, stepId: string, text: string) {
    const inv = this.inventions.get(id)!;
    inv.ai = { ...inv.ai, [stepId]: text };
    return Promise.resolve();
  }
  getConversation(id: string, studentId: string) {
    const c = this.conversations.get(id);
    return Promise.resolve(
      c && c.student_id === studentId ? { id: c.id, summary: c.summary, summarized_upto: c.summarized_upto } : null,
    );
  }
  createConversation(studentId: string, title: string) {
    const id = `33333333-3333-4333-8333-${String(++this.convSeq).padStart(12, '0')}`;
    this.conversations.set(id, { id, student_id: studentId, title, summary: null, summarized_upto: 0 });
    return Promise.resolve(id);
  }
  private chat(conversationId: string) {
    return this.messages
      .filter((m) => m.conversation_id === conversationId && (m.role === 'user' || m.role === 'assistant') && !m.blocked)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  }
  recentMessages(conversationId: string, n: number) {
    return Promise.resolve(this.chat(conversationId).slice(-n));
  }
  countMessages(conversationId: string) {
    return Promise.resolve(this.chat(conversationId).length);
  }
  messagesFrom(conversationId: string, offset: number) {
    return Promise.resolve(this.chat(conversationId).slice(offset));
  }
  updateConversationSummary(id: string, summary: string, upto: number) {
    const c = this.conversations.get(id)!;
    c.summary = summary;
    c.summarized_upto = upto;
    return Promise.resolve();
  }
  insertMessage(row: MessageInsert) {
    const id = this.nextId++;
    this.messages.push({ ...row, id, created_at: this.now() });
    return Promise.resolve(id);
  }
  markBlocked(id: number) {
    this.messages.find((m) => m.id === id)!.blocked = true;
    return Promise.resolve();
  }
  deleteConversation(id: string) {
    this.conversations.delete(id);
    for (const m of this.messages) if (m.conversation_id === id) m.conversation_id = null;
    return Promise.resolve();
  }
  releaseBudgetAlert(month: string, prev: string | null) {
    if (this.settings.budget_alert_sent_month === month) this.settings.budget_alert_sent_month = prev;
    return Promise.resolve();
  }
  insertFlag(row: FlagInsert) {
    this.flags.push(row);
    return Promise.resolve();
  }
  claimBudgetAlert(month: string) {
    if (this.settings.budget_alert_sent_month === month) return Promise.resolve(false);
    this.settings.budget_alert_sent_month = month;
    return Promise.resolve(true);
  }
  rows(role: string) {
    return this.messages.filter((m) => m.role === role);
  }
}

const USAGE: Usage = { input_tokens: 100, output_tokens: 40 };

function setup(opts: {
  answer?: string[];
  usage?: Usage;
  streamThrows?: boolean;
  moderation?: (text: string) => { flag: boolean; reason: string } | 'throw';
  summary?: string;
  notifyOk?: boolean;
} = {}) {
  let now = NOW;
  const db = new FakeDb(() => now);
  const pending: Promise<unknown>[] = [];
  const notes: string[] = [];
  const streamCalls: StreamOpts[] = [];
  const callCalls: CallOpts[] = [];
  const modCalls: string[] = [];
  const deps: HandlerDeps = {
    db,
    now: () => now,
    waitUntil: (p) => {
      pending.push(p);
    },
    notify: (t) => {
      notes.push(t);
      return Promise.resolve(opts.notifyOk ?? true);
    },
    moderate: (text, _model) => {
      modCalls.push(text);
      const v = opts.moderation ? opts.moderation(text) : { flag: false, reason: '' };
      if (v === 'throw') return Promise.reject(new Error('network'));
      return Promise.resolve({ ...v, usage: { input_tokens: 50, output_tokens: 5 } });
    },
    callMessage: (o) => {
      callCalls.push(o);
      return Promise.resolve({ text: opts.summary ?? '요약된 내용', usage: { input_tokens: 300, output_tokens: 60 } });
    },
    streamMessage: async (o) => {
      streamCalls.push(o);
      if (opts.streamThrows) throw new Error('anthropic_http_500: boom');
      let text = '';
      for (const piece of opts.answer ?? ['안녕', '하세요', '!']) {
        await new Promise((r) => setTimeout(r, 5));
        text += piece;
        o.onText(piece);
      }
      return { text, usage: opts.usage ?? USAGE, stopped: 'end' as const };
    },
  };
  const handler = createHandler(deps);
  const drain = async () => {
    while (pending.length) await pending.shift();
  };
  return {
    db,
    deps,
    handler,
    drain,
    notes,
    streamCalls,
    callCalls,
    modCalls,
    setNow: (d: Date) => {
      now = d;
    },
  };
}

function post(body: unknown, token: string | null = TOKEN, origin?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (origin) headers.origin = origin;
  return new Request('http://localhost/functions/v1/chat', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function events(res: Response) {
  const raw = await res.text();
  return raw.split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)));
}

// ---------------------------------------------------------------- happy path

Deno.test('robot_chat streams deltas then done, records user+assistant with cost', async () => {
  const t = setup();
  const res = await t.handler(post({ feature: 'robot_chat', text: '모터가 안 돌아요' }));
  assertEquals(res.status, 200);
  assertStringIncludes(res.headers.get('content-type') ?? '', 'text/event-stream');
  const evs = await events(res);
  await t.drain();
  assertEquals(evs.filter((e) => e.type === 'delta').map((e) => e.text).join(''), '안녕하세요!');
  const done = evs.at(-1);
  assertEquals(done.type, 'done');
  const user = t.db.rows('user');
  const asst = t.db.rows('assistant');
  assertEquals(user.length, 1);
  assertEquals(asst.length, 1);
  assertEquals(user[0].content, '모터가 안 돌아요');
  assertEquals(asst[0].content, '안녕하세요!');
  assertEquals(asst[0].model, 'claude-haiku-5-5');
  assertEquals(asst[0].output_tokens, 40);
  assert((asst[0].cost_usd ?? 0) > 0);
  assertEquals(done.model, 'claude-haiku-5-5');
  assertEquals(done.messageId, String(asst[0].id));
  assertEquals(done.conversationId, asst[0].conversation_id);
  assertEquals(done.remaining, { invent: 30, robot_chat: 59, robot_code: 15 });
  // moderation calls (input + output) are recorded as internal rows with cost
  const internal = t.db.rows('internal');
  assertEquals(internal.length, 2);
  assert(internal.every((m) => m.feature === 'moderation' && (m.cost_usd ?? 0) > 0));
  // haiku model, robot_chat max_tokens and system prompt
  assertEquals(t.streamCalls[0].model, 'claude-haiku-5-5');
  assertEquals(t.streamCalls[0].max_tokens, 1500);
  assertStringIncludes(t.streamCalls[0].system, '로봇');
});

Deno.test('robot_code uses sonnet with 4000 tokens', async () => {
  const t = setup();
  const res = await t.handler(post({ feature: 'robot_code', text: 'print(1)' }));
  await events(res);
  await t.drain();
  assertEquals(t.streamCalls[0].model, 'claude-sonnet-5-5');
  assertEquals(t.streamCalls[0].max_tokens, 4000);
});

// ---------------------------------------------------------------- refusals

Deno.test('suspended student → 403 not_active, nothing recorded', async () => {
  const t = setup();
  t.db.students.get(STUDENT_ID)!.active = false;
  const res = await t.handler(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 403);
  assertEquals((await res.json()).error, 'not_active');
  assertEquals(t.db.messages.length, 0);
  assertEquals(t.streamCalls.length, 0);
});

Deno.test('unknown student row → 403 not_active', async () => {
  const t = setup();
  t.db.students.clear();
  const res = await t.handler(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 403);
  assertEquals((await res.json()).error, 'not_active');
});

Deno.test('no consent → 403 no_consent', async () => {
  const t = setup();
  t.db.students.get(STUDENT_ID)!.consent_on = null;
  const res = await t.handler(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 403);
  assertEquals((await res.json()).error, 'no_consent');
  assertEquals(t.streamCalls.length, 0);
});

Deno.test('missing / bad token → 401 auth', async () => {
  const t = setup();
  const a = await t.handler(post({ feature: 'robot_chat', text: '안녕' }, null));
  assertEquals(a.status, 401);
  assertEquals((await a.json()).error, 'auth');
  const b = await t.handler(post({ feature: 'robot_chat', text: '안녕' }, 'bad'));
  assertEquals(b.status, 401);
  await b.body?.cancel();
});

Deno.test('12,001 chars → 429 too_long, no rows, no AI call', async () => {
  const t = setup();
  const res = await t.handler(post({ feature: 'robot_code', text: 'a'.repeat(12001) }));
  assertEquals(res.status, 429);
  const j = await res.json();
  assertEquals(j.error, 'too_long');
  assertStringIncludes(j.message, '글이 너무 길어요');
  assertEquals(t.db.messages.length, 0);
  assertEquals(t.modCalls.length, 0);
  assertEquals(t.streamCalls.length, 0);
  assertEquals(t.db.conversations.size, 0);
});

Deno.test('student limit robot_code:0 → 429 daily_limit', async () => {
  const t = setup();
  t.db.students.get(STUDENT_ID)!.daily_limits = { robot_code: 0 };
  const res = await t.handler(post({ feature: 'robot_code', text: '코드 봐 줘' }));
  assertEquals(res.status, 429);
  const j = await res.json();
  assertEquals(j.error, 'daily_limit');
  assert(j.message.length > 0);
  assertEquals(t.db.messages.length, 0);
});

Deno.test('outside hours → 429 outside_hours', async () => {
  const t = setup();
  t.setNow(new Date('2026-12-10T15:00:00Z')); // 00:00 KST
  const res = await t.handler(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 429);
  assertEquals((await res.json()).error, 'outside_hours');
});

Deno.test('budget used up → robot_code 429 budget_exceeded, invent drops to haiku', async () => {
  const t = setup();
  t.db.baseCost = 40;
  t.db.settings.budget_alert_sent_month = kstMonth(NOW);
  const res = await t.handler(post({ feature: 'robot_code', text: '코드' }));
  assertEquals(res.status, 429);
  assertEquals((await res.json()).error, 'budget_exceeded');
  t.db.inventions.set(INVENTION_ID, { student_id: STUDENT_ID, data: { motive: '불편했다' }, ai: {}, updated_at: 'X' });
  const inv = await t.handler(post({ feature: 'invent', inventionId: INVENTION_ID, stepId: 'motive' }));
  const invEvs = await events(inv);
  await t.drain();
  assertEquals(invEvs.at(-1).model, 'claude-haiku-5-5');
  assertEquals(t.streamCalls[0].model, 'claude-haiku-5-5');
  assertEquals(t.db.rows('assistant')[0].model, 'claude-haiku-5-5');
});

Deno.test('bad bodies → 400', async () => {
  const t = setup();
  for (
    const body of [
      'not json',
      { feature: 'nope', text: 'a' },
      { feature: 'robot_chat' },
      { feature: 'robot_chat', text: '   ' },
      { feature: 'robot_chat', text: 'a', conversationId: 'x' },
      { feature: 'invent', inventionId: INVENTION_ID, stepId: 'zzz' },
      { feature: 'invent', inventionId: 'nope', stepId: 'motive' },
    ]
  ) {
    const res = await t.handler(post(body));
    assertEquals(res.status, 400, JSON.stringify(body));
    assertEquals((await res.json()).error, 'bad_request');
  }
  assertEquals(t.db.messages.length, 0);
});

Deno.test('someone else\'s invention / conversation → 404', async () => {
  const t = setup();
  t.db.inventions.set(INVENTION_ID, { student_id: 'other', data: {}, ai: {}, updated_at: 'X' });
  const a = await t.handler(post({ feature: 'invent', inventionId: INVENTION_ID, stepId: 'motive' }));
  assertEquals(a.status, 404);
  await a.body?.cancel();
  const cid = await t.db.createConversation('other', 't');
  const b = await t.handler(post({ feature: 'robot_chat', conversationId: cid, text: '안녕' }));
  assertEquals(b.status, 404);
  await b.body?.cancel();
  assertEquals(t.streamCalls.length, 0);
});

// ---------------------------------------------------------------- PII

Deno.test('phone number is masked in the stored row and in what is sent to Claude', async () => {
  const t = setup();
  const res = await t.handler(post({ feature: 'robot_chat', text: '제 번호는 010-1234-5678 이에요' }));
  await events(res);
  await t.drain();
  const user = t.db.rows('user')[0];
  assertStringIncludes(user.content, '[가림]');
  assert(!user.content.includes('1234'));
  const sent = JSON.stringify(t.streamCalls[0].messages);
  assert(!sent.includes('1234-5678'));
  assert(!t.modCalls.join().includes('1234-5678'));
  assert(!t.db.conversations.values().next().value!.title.includes('5678'));
});

// ---------------------------------------------------------------- client disconnect (Review Focus 2)

Deno.test('client abort mid-stream: server keeps going and records usage', async () => {
  const t = setup({ answer: ['하나', '둘', '셋', '넷', '다섯'], usage: { input_tokens: 80, output_tokens: 25 } });
  const res = await t.handler(post({ feature: 'robot_chat', text: '긴 답 줘' }));
  assertEquals(res.status, 200);
  const reader = res.body!.getReader();
  await reader.read(); // first delta arrives
  await reader.cancel(); // student closed the window
  await t.drain();
  const asst = t.db.rows('assistant');
  assertEquals(asst.length, 1);
  assertEquals(asst[0].content, '하나둘셋넷다섯');
  assertEquals(asst[0].output_tokens, 25);
  assert((asst[0].cost_usd ?? 0) > 0);
  assertEquals(t.db.rows('user').length, 1);
  assertEquals(await t.db.usageToday(STUDENT_ID, 'robot_chat'), 1);
});

Deno.test('stream cut by Anthropic after some text: usage recorded, no done event', async () => {
  const t = setup();
  t.deps.streamMessage = (o) => {
    o.onText('반쯤');
    return Promise.resolve({ text: '반쯤', usage: { input_tokens: 10, output_tokens: 3 }, stopped: 'error' as const });
  };
  const handler = createHandler(t.deps);
  const res = await handler(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 200);
  const evs = await events(res);
  await t.drain();
  assert(!evs.some((e) => e.type === 'done'));
  assertEquals(t.db.rows('assistant')[0].output_tokens, 3);
});

Deno.test('Anthropic HTTP error before any text → 502 JSON, nothing counted', async () => {
  const t = setup({ streamThrows: true });
  const res = await t.handler(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 502);
  const j = await res.json();
  assertEquals(j.error, 'server');
  assertEquals(j.message, '잠시 문제가 생겼어요. 다시 해 볼까요?');
  await t.drain();
  const user = t.db.rows('user');
  assertEquals(user.length, 1); // counted up front (R12) ...
  assertEquals(user[0].blocked, true); // ... then released so it does not count
  assertEquals(await t.db.usageToday(STUDENT_ID, 'robot_chat'), 0);
  assertEquals(t.db.rows('assistant').length, 0);
  assertEquals(t.db.conversations.size, 0); // the empty new conversation is removed
});

Deno.test('stream ended with no text (aborted upstream) → 502 JSON but usage recorded', async () => {
  const t = setup();
  t.deps.streamMessage = () =>
    Promise.resolve({ text: '', usage: { input_tokens: 90, output_tokens: 0 }, stopped: 'aborted' as const });
  const res = await createHandler(t.deps)(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 502);
  await res.body?.cancel();
  await t.drain();
  assertEquals(t.db.rows('assistant')[0].input_tokens, 90);
});

// ---------------------------------------------------------------- invent

Deno.test('invent: reads saved text, writes ai[stepId] only (data/updated_at untouched)', async () => {
  const t = setup({ answer: ['좋아요. ', '경험이 보여요.'] });
  const data = { title: '문고리', idea: '문을 잡아 주는 문고리', motive: '택배를 들고 문을 잡기 힘들었다. 엄마 010-9999-8888' };
  t.db.inventions.set(INVENTION_ID, {
    student_id: STUDENT_ID,
    data: structuredClone(data),
    ai: { idea: '이전 피드백' },
    updated_at: '2026-12-10T02:00:00Z',
  });
  const res = await t.handler(
    post({ feature: 'invent', inventionId: INVENTION_ID, stepId: 'motive', text: '화면이 보낸 글은 무시' }),
  );
  assertEquals(res.status, 200);
  const evs = await events(res);
  await t.drain();
  const done = evs.at(-1);
  assertEquals(done.type, 'done');
  assertEquals(done.remaining.invent, 29);
  const inv = t.db.inventions.get(INVENTION_ID)!;
  assertEquals(inv.ai, { idea: '이전 피드백', motive: '좋아요. 경험이 보여요.' });
  assertEquals(inv.data, data);
  assertEquals(inv.updated_at, '2026-12-10T02:00:00Z');
  const user = t.db.rows('user')[0];
  assertEquals(user.feature, 'invent');
  assertEquals(user.invention_id, INVENTION_ID);
  assertEquals(user.step_id, 'motive');
  assertStringIncludes(user.content, '택배를 들고');
  assertStringIncludes(user.content, '[가림]');
  assert(!user.content.includes('9999'));
  const sent = t.streamCalls[0].messages;
  assertEquals(sent.length, 1);
  assertStringIncludes(sent[0].content, '택배를 들고');
  assert(!sent[0].content.includes('화면이 보낸'));
  assert(!sent[0].content.includes('9999'));
  assertEquals(t.streamCalls[0].model, 'claude-sonnet-5-5');
  assertEquals(t.streamCalls[0].max_tokens, 1500);
  assertStringIncludes(t.streamCalls[0].system, '발명');
  assertEquals(t.db.rows('assistant')[0].step_id, 'motive');
});

// ---------------------------------------------------------------- moderation

Deno.test('blocked input → 422, user row blocked, input flag, teacher notified by code', async () => {
  const t = setup({ moderation: (s) => s.includes('나쁜') ? { flag: true, reason: '폭력' } : { flag: false, reason: '' } });
  t.db.students.get(STUDENT_ID)!.daily_limits = null;
  const res = await t.handler(post({ feature: 'robot_chat', text: '나쁜 말' }));
  assertEquals(res.status, 422);
  const j = await res.json();
  assertEquals(j.error, 'blocked');
  assertEquals(j.message, '이 내용은 도와줄 수 없어요. 궁금한 점은 강사님께 물어보세요.');
  await t.drain();
  assertEquals(t.streamCalls.length, 0);
  const user = t.db.rows('user');
  assertEquals(user.length, 1);
  assertEquals(user[0].blocked, true);
  assertEquals(t.db.flags.length, 1);
  assertEquals(t.db.flags[0].direction, 'input');
  assertEquals(t.db.flags[0].message_id, user[0].id);
  assertEquals(t.db.flags[0].reason, '폭력');
  assertEquals(t.notes.length, 1);
  assertStringIncludes(t.notes[0], 'TEST-01');
  assertStringIncludes(t.notes[0], '\n내용: 나쁜 말'); // R15: the teacher sees what was blocked
  assertEquals(user[0].content, '나쁜 말');
  // blocked request does not use up the daily count; moderation cost is recorded
  assertEquals(await t.db.usageToday(STUDENT_ID, 'robot_chat'), 0);
  const mod = t.db.rows('internal');
  assertEquals(mod.length, 1);
  assertEquals(mod[0].feature, 'moderation');
  assert((mod[0].cost_usd ?? 0) > 0);
  assertEquals(t.db.conversations.size, 0);
});

Deno.test('flagged output → output flag + notify, answer still delivered', async () => {
  const t = setup({
    answer: ['위험한 ', '답'],
    moderation: (s) => s.includes('위험한') ? { flag: true, reason: '위험 행동' } : { flag: false, reason: '' },
  });
  const res = await t.handler(post({ feature: 'robot_chat', text: '배터리' }));
  const evs = await events(res);
  await t.drain();
  assertEquals(evs.at(-1).type, 'done');
  assertEquals(t.db.flags.length, 1);
  assertEquals(t.db.flags[0].direction, 'output');
  assertEquals(t.db.flags[0].message_id, t.db.rows('assistant')[0].id);
  assertEquals(t.notes.length, 1);
  assertStringIncludes(t.notes[0], 'TEST-01');
  assertStringIncludes(t.notes[0], '\n내용: 위험한 답'); // R15: excerpt of the flagged answer
});

Deno.test('R15 alert excerpt: masked, one line, at most 80 characters', async () => {
  const long = '나쁜 말 010-1234-5678\n' + '가'.repeat(200);
  const t = setup({ moderation: (s) => s.includes('나쁜') ? { flag: true, reason: '폭력' } : { flag: false, reason: '' } });
  const res = await t.handler(post({ feature: 'robot_chat', text: long }));
  assertEquals(res.status, 422);
  await res.body?.cancel();
  await t.drain();
  const line = t.notes[0].split('\n').find((l) => l.startsWith('내용: '))!;
  const ex = line.slice('내용: '.length);
  assertEquals([...ex].length, 80);
  assert(ex.endsWith('…'));
  assert(!ex.includes('010-1234-5678'));
  assertStringIncludes(ex, '나쁜 말 [가림] 가');
  // the full (masked) text is kept on the blocked row for the admin 차단 기록 tab
  assertStringIncludes(t.db.rows('user')[0].content, '가'.repeat(200));
});

Deno.test('excerpt(): masks PII in answers too, collapses whitespace, short text unchanged', () => {
  assertEquals(excerpt('  짧은\n\n글  '), '짧은 글');
  assertEquals(excerpt('메일 a@b.co 로 보내'), '메일 [가림] 로 보내');
  assertEquals([...excerpt('x'.repeat(81))].length, 80);
  assertEquals(excerpt('x'.repeat(80)), 'x'.repeat(80));
});

Deno.test('moderation failure is fail-open and records no extra row', async () => {
  const t = setup({ moderation: () => 'throw' });
  const res = await t.handler(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 200);
  await events(res);
  await t.drain();
  assertEquals(t.db.rows('assistant').length, 1);
  assertEquals(t.db.rows('internal').length, 0);
});

// ---------------------------------------------------------------- budget alert

Deno.test('80% budget alert is sent once per KST month', async () => {
  const t = setup();
  t.db.baseCost = 31.99999;
  t.db.settings.budget_alert_sent_month = '2026-11';
  for (let i = 0; i < 2; i++) {
    const res = await t.handler(post({ feature: 'robot_chat', text: `질문 ${i}` }));
    await events(res);
    await t.drain();
  }
  const alerts = t.notes.filter((n) => n.includes('80%'));
  assertEquals(alerts.length, 1);
  assertEquals(t.db.settings.budget_alert_sent_month, '2026-12');
});

Deno.test('below 80% → no alert', async () => {
  const t = setup();
  t.db.baseCost = 10;
  const res = await t.handler(post({ feature: 'robot_chat', text: '질문' }));
  await events(res);
  await t.drain();
  assertEquals(t.notes.length, 0);
  assertEquals(t.db.settings.budget_alert_sent_month, null);
});

// ---------------------------------------------------------------- conversations

Deno.test('new robot conversation: row created with 30-char masked title', async () => {
  const t = setup();
  const text = '010-1111-2222 로봇 팔이 왼쪽으로만 돌아가요. 오른쪽으로도 돌게 하려면 어떻게 하나요?';
  const res = await t.handler(post({ feature: 'robot_chat', text }));
  const evs = await events(res);
  await t.drain();
  assertEquals(t.db.conversations.size, 1);
  const conv = [...t.db.conversations.values()][0];
  assertEquals(conv.student_id, STUDENT_ID);
  assertEquals([...conv.title].length, 30);
  assert(conv.title.startsWith('[가림] 로봇 팔이'));
  assertEquals(evs.at(-1).conversationId, conv.id);
  assert(t.db.messages.filter((m) => m.role !== 'internal').every((m) => m.conversation_id === conv.id));
});

Deno.test('existing conversation: summary + last 10 messages sent as history', async () => {
  const t = setup();
  const cid = await t.db.createConversation(STUDENT_ID, '이전');
  t.db.conversations.get(cid)!.summary = '모터 이야기를 했다';
  for (let i = 0; i < 12; i++) {
    await t.db.insertMessage({
      student_id: STUDENT_ID,
      feature: 'robot_chat',
      role: i % 2 ? 'assistant' : 'user',
      content: `m${i}`,
      conversation_id: cid,
    });
  }
  const res = await t.handler(post({ feature: 'robot_chat', conversationId: cid, text: '새 질문' }));
  const evs = await events(res);
  await t.drain();
  const sent = t.streamCalls[0].messages;
  assertEquals(sent.length, 11);
  assertStringIncludes(sent[0].content, '지난 대화 요약: 모터 이야기를 했다');
  assertStringIncludes(sent[0].content, 'm2');
  assertEquals(sent.at(-1), { role: 'user', content: '새 질문' });
  assertEquals(evs.at(-1).conversationId, cid);
  assertEquals(t.db.conversations.size, 1);
  assertEquals(t.callCalls.length, 0); // 14 messages, no summary yet
});

Deno.test('summary is made with haiku once unsummarized messages pass 20', async () => {
  const t = setup({ summary: '학생은 라인트레이서를 만들고 있다' });
  const cid = await t.db.createConversation(STUDENT_ID, '이전');
  for (let i = 0; i < 20; i++) {
    await t.db.insertMessage({
      student_id: STUDENT_ID,
      feature: 'robot_chat',
      role: i % 2 ? 'assistant' : 'user',
      content: `m${i}`,
      conversation_id: cid,
    });
  }
  const res = await t.handler(post({ feature: 'robot_chat', conversationId: cid, text: '질문' }));
  await events(res);
  await t.drain();
  assertEquals(t.callCalls.length, 1);
  const call = t.callCalls[0];
  assertEquals(call.model, 'claude-haiku-5-5');
  assertEquals(call.max_tokens, 600);
  assertStringIncludes(call.messages[0].content, 'm0');
  assertStringIncludes(call.messages[0].content, '질문');
  const conv = t.db.conversations.get(cid)!;
  assertEquals(conv.summary, '학생은 라인트레이서를 만들고 있다');
  assertEquals(conv.summarized_upto, 22);
  const sumRows = t.db.messages.filter((m) => m.feature === 'summary');
  assertEquals(sumRows.length, 1);
  assertEquals(sumRows[0].role, 'internal');
  assert((sumRows[0].cost_usd ?? 0) > 0);
  // summary/moderation rows don't count as usage: 10 seeded user rows + this request
  assertEquals(await t.db.usageToday(STUDENT_ID, 'robot_chat'), 11);
});

// ---------------------------------------------------------------- HTTP / CORS

Deno.test('CORS: allowed origins echoed, others not; OPTIONS preflight', async () => {
  const t = setup();
  for (const o of ['https://ai.robomakers.co.kr', 'http://localhost:8888']) {
    const pre = await t.handler(new Request('http://x/chat', { method: 'OPTIONS', headers: { origin: o } }));
    assertEquals(pre.status, 204);
    assertEquals(pre.headers.get('access-control-allow-origin'), o);
    const allow = pre.headers.get('access-control-allow-headers') ?? '';
    for (const h of ['authorization', 'apikey', 'content-type']) assertStringIncludes(allow, h);
  }
  const bad = await t.handler(new Request('http://x/chat', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }));
  assertEquals(bad.headers.get('access-control-allow-origin'), null);
  await bad.body?.cancel();
  const r = await t.handler(post({ feature: 'robot_chat', text: '안녕' }, TOKEN, 'https://ai.robomakers.co.kr'));
  assertEquals(r.headers.get('access-control-allow-origin'), 'https://ai.robomakers.co.kr');
  await events(r);
  const e = await t.handler(post({ feature: 'robot_chat', text: '안녕' }, null, 'https://ai.robomakers.co.kr'));
  assertEquals(e.headers.get('access-control-allow-origin'), 'https://ai.robomakers.co.kr');
  await e.body?.cancel();
  await t.drain();
});

Deno.test('GET → 405', async () => {
  const t = setup();
  const r = await t.handler(new Request('http://x/chat'));
  assertEquals(r.status, 405);
  await r.body?.cancel();
});

Deno.test('flagged input + DB error → 500, never sent to Claude', async () => {
  const t = setup({ moderation: () => ({ flag: true, reason: '폭력' }) });
  t.db.insertMessage = () => Promise.reject(new Error('db down'));
  const res = await t.handler(post({ feature: 'robot_chat', text: '나쁜 말' }));
  assertEquals(res.status, 500);
  assertEquals((await res.json()).error, 'server');
  await t.drain();
  assertEquals(t.streamCalls.length, 0);
});

// ---------------------------------------------------------------- fix round 1

Deno.test('invent: huge idea is clipped in the prompt; student content sent stays under the cap', async () => {
  const t = setup();
  t.db.inventions.set(INVENTION_ID, {
    student_id: STUDENT_ID,
    data: { title: '문고리', idea: 'x'.repeat(30_000), motive: '택배를 들고 문을 잡기 힘들었다' },
    ai: {},
    updated_at: 'U',
  });
  const res = await t.handler(post({ feature: 'invent', inventionId: INVENTION_ID, stepId: 'motive' }));
  assertEquals(res.status, 200);
  await events(res);
  await t.drain();
  const sent = t.streamCalls[0].messages[0].content;
  const xs = [...sent].filter((c) => c === 'x').length;
  assertEquals(xs, 2000);
  assert(xs + '택배를 들고 문을 잡기 힘들었다'.length <= 12_000);
  // moderation saw the context too
  assertStringIncludes(t.modCalls[0], 'x'.repeat(2000));
  assertStringIncludes(t.modCalls[0], '택배를');
});

Deno.test('invent: step text + clipped context over 12,000 → too_long', async () => {
  const t = setup();
  t.db.inventions.set(INVENTION_ID, {
    student_id: STUDENT_ID,
    data: { idea: 'x'.repeat(30_000), motive: 'm'.repeat(11_000) },
    ai: {},
    updated_at: 'U',
  });
  const res = await t.handler(post({ feature: 'invent', inventionId: INVENTION_ID, stepId: 'motive' }));
  assertEquals(res.status, 429);
  assertEquals((await res.json()).error, 'too_long');
  assertEquals(t.streamCalls.length, 0);
  assertEquals(t.modCalls.length, 0);
});

Deno.test('invent: flagged text in the idea (context) → blocked', async () => {
  const t = setup({ moderation: (s) => s.includes('나쁜') ? { flag: true, reason: '폭력' } : { flag: false, reason: '' } });
  t.db.inventions.set(INVENTION_ID, {
    student_id: STUDENT_ID,
    data: { idea: '나쁜 아이디어', motive: '평범한 동기' },
    ai: {},
    updated_at: 'U',
  });
  const res = await t.handler(post({ feature: 'invent', inventionId: INVENTION_ID, stepId: 'motive' }));
  assertEquals(res.status, 422);
  await res.body?.cancel();
  await t.drain();
  assertEquals(t.streamCalls.length, 0);
  assertEquals(t.db.flags[0].direction, 'input');
  // the blocked row shows the teacher the step text and the context that was checked with it
  const row = t.db.rows('user')[0];
  assertEquals(row.blocked, true);
  assertStringIncludes(row.content, '평범한 동기');
  assertStringIncludes(row.content, '[작품 맥락]');
  assertStringIncludes(row.content, '나쁜 아이디어');
  assertStringIncludes(t.notes[0], '내용: 평범한 동기 [작품 맥락]');
});

Deno.test('invent: malformed stored data (prior not an array, data not an object) → 200', async () => {
  const t = setup();
  t.db.inventions.set(INVENTION_ID, { student_id: STUDENT_ID, data: { prior: 'oops', kw: 3 }, ai: {}, updated_at: 'U' });
  const a = await t.handler(post({ feature: 'invent', inventionId: INVENTION_ID, stepId: 'search' }));
  assertEquals(a.status, 200);
  await events(a);
  t.db.inventions.get(INVENTION_ID)!.data = ['not', 'object'] as unknown as Record<string, unknown>;
  const b = await t.handler(post({ feature: 'invent', inventionId: INVENTION_ID, stepId: 'motive' }));
  assertEquals(b.status, 200);
  await events(b);
  await t.drain();
});

Deno.test('R12: the counted user row exists before streaming, so a parallel request hits the limit', async () => {
  const t = setup();
  t.db.students.get(STUDENT_ID)!.daily_limits = { robot_chat: 2 };
  await t.db.insertMessage({ student_id: STUDENT_ID, feature: 'robot_chat', role: 'user', content: '이전' });
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  let started!: () => void;
  const streaming = new Promise<void>((r) => (started = r));
  t.deps.streamMessage = async (o) => {
    started();
    await hold;
    o.onText('답');
    return { text: '답', usage: USAGE, stopped: 'end' as const };
  };
  const h = createHandler(t.deps);
  const first = h(post({ feature: 'robot_chat', text: '첫 번째' }));
  await streaming; // request 1 is now waiting on Claude
  const second = await h(post({ feature: 'robot_chat', text: '두 번째' }));
  assertEquals(second.status, 429);
  assertEquals((await second.json()).error, 'daily_limit');
  release();
  const r1 = await first;
  assertEquals(r1.status, 200);
  const evs = await events(r1);
  await t.drain();
  assertEquals(evs.at(-1).type, 'done');
  assertEquals(evs.at(-1).remaining.robot_chat, 0);
  assertEquals(t.db.rows('user').filter((m) => !m.blocked).length, 2);
});

Deno.test('assistant row insert is retried once', async () => {
  const t = setup();
  const orig = t.db.insertMessage.bind(t.db);
  let failed = false;
  t.db.insertMessage = (row) => {
    if (row.role === 'assistant' && !failed) {
      failed = true;
      return Promise.reject(new Error('blip'));
    }
    return orig(row);
  };
  const res = await t.handler(post({ feature: 'robot_chat', text: '안녕' }));
  const evs = await events(res);
  await t.drain();
  assertEquals(t.db.rows('assistant').length, 1);
  assertEquals(evs.at(-1).type, 'done');
});

Deno.test('history sent to Claude is capped at 24,000 chars (oldest dropped)', async () => {
  const t = setup();
  const cid = await t.db.createConversation(STUDENT_ID, '긴 대화');
  t.db.conversations.get(cid)!.summary = '요약'.repeat(500);
  for (let i = 0; i < 10; i++) {
    await t.db.insertMessage({
      student_id: STUDENT_ID,
      feature: 'robot_code',
      role: i % 2 ? 'assistant' : 'user',
      content: `${i}`.repeat(5000),
      conversation_id: cid,
    });
  }
  const res = await t.handler(post({ feature: 'robot_code', conversationId: cid, text: '마지막 질문' }));
  await events(res);
  await t.drain();
  const sent = t.streamCalls[0].messages;
  const total = sent.reduce((n, m) => n + m.content.length, 0);
  assert(total <= 24_000, `total ${total}`);
  assertEquals(sent[0].role, 'user');
  assertStringIncludes(sent[0].content, '지난 대화 요약');
  assertEquals(sent.at(-1)!.content, '마지막 질문');
  assertStringIncludes(sent.at(-2)!.content, '9'); // newest kept
});

Deno.test('summary transcript is capped (last 40 messages, 30,000 chars)', async () => {
  const t = setup();
  const cid = await t.db.createConversation(STUDENT_ID, '이전');
  for (let i = 0; i < 60; i++) {
    await t.db.insertMessage({
      student_id: STUDENT_ID,
      feature: 'robot_chat',
      role: i % 2 ? 'assistant' : 'user',
      content: `#${i}#` + 'a'.repeat(1400),
      conversation_id: cid,
    });
  }
  const res = await t.handler(post({ feature: 'robot_chat', conversationId: cid, text: '질문' }));
  await events(res);
  await t.drain();
  assertEquals(t.callCalls.length, 1);
  const content = t.callCalls[0].messages[0].content;
  assert(content.length <= 31_000, `len ${content.length}`);
  assert(!content.includes('#0#'));
  assertStringIncludes(content, '질문');
  assertEquals(t.db.conversations.get(cid)!.summarized_upto, 62);
});

Deno.test('non-numeric per-student limit is ignored (settings limit used)', async () => {
  const t = setup();
  t.db.students.get(STUDENT_ID)!.daily_limits = { robot_code: '0' } as unknown as { robot_code: number };
  const res = await t.handler(post({ feature: 'robot_code', text: '코드' }));
  assertEquals(res.status, 200);
  const evs = await events(res);
  await t.drain();
  assertEquals(evs.at(-1).remaining.robot_code, 14);
});

Deno.test('budget alert: failed notify releases the claim so a later request retries', async () => {
  const t = setup({ notifyOk: false });
  t.db.baseCost = 35;
  t.db.settings.budget_alert_sent_month = '2026-11';
  const a = await t.handler(post({ feature: 'robot_chat', text: '질문 1' }));
  await events(a);
  await t.drain();
  assertEquals(t.db.settings.budget_alert_sent_month, '2026-11');
  const b = await t.handler(post({ feature: 'robot_chat', text: '질문 2' }));
  await events(b);
  await t.drain();
  assertEquals(t.notes.filter((n) => n.includes('80%')).length, 2);
});

Deno.test('no first text within the timeout → upstream aborted, 502, request not counted', async () => {
  const t = setup();
  let aborted = false;
  t.deps.firstTextTimeoutMs = 20;
  t.deps.streamMessage = (o) =>
    new Promise((resolve) => {
      o.signal!.addEventListener('abort', () => {
        aborted = true;
        resolve({ text: '', usage: { input_tokens: 0, output_tokens: 0 }, stopped: 'aborted' });
      });
    });
  const res = await createHandler(t.deps)(post({ feature: 'robot_chat', text: '안녕' }));
  assertEquals(res.status, 502);
  await res.body?.cancel();
  await t.drain();
  assert(aborted);
  assertEquals(await t.db.usageToday(STUDENT_ID, 'robot_chat'), 0);
  assertEquals(t.db.conversations.size, 0);
});

Deno.test('text arriving before the timeout is not aborted', async () => {
  const t = setup({ answer: ['a', 'b', 'c'] });
  t.deps.firstTextTimeoutMs = 1;
  let signal: AbortSignal | undefined;
  const inner = t.deps.streamMessage;
  t.deps.streamMessage = (o) => {
    signal = o.signal;
    o.onText('');
    return inner(o);
  };
  const res = await createHandler(t.deps)(post({ feature: 'robot_chat', text: '안녕' }));
  const evs = await events(res);
  await t.drain();
  assertEquals(evs.at(-1).type, 'done');
  assertEquals(signal!.aborted, false);
});
