import { assertEquals } from 'jsr:@std/assert@1';
import { buildHistory, needsSummary } from './history.ts';
import { notifyTeacher } from './telegram.ts';

const mk = (n: number, startRole: 'user' | 'assistant' = 'user') =>
  Array.from({ length: n }, (_, i) => ({
    role: ((i % 2 === 0) === (startRole === 'user') ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `m${i}`,
  }));

Deno.test('buildHistory: last 10 + new question, length 11', () => {
  const r = buildHistory(null, mk(12), '새 질문');
  assertEquals(r.length, 11);
  assertEquals(r[r.length - 1], { role: 'user', content: '새 질문' });
  assertEquals(r[0].role, 'user'); // m2 is user
  assertEquals(r[0].content, 'm2');
});

Deno.test('buildHistory: drops leading assistant after slice', () => {
  const r = buildHistory(null, mk(11), 'q'); // slice(-10) starts at m1 (assistant)
  assertEquals(r[0].role, 'user');
  assertEquals(r[0].content, 'm2');
  assertEquals(r.length, 10);
});

Deno.test('buildHistory: summary prefixes first user message', () => {
  const r = buildHistory('로봇 이야기', mk(4), 'q');
  assertEquals(r[0].content, '지난 대화 요약: 로봇 이야기\n\nm0');
});

Deno.test('buildHistory: summary with empty recent prefixes new question', () => {
  const r = buildHistory('요약', [], 'q');
  assertEquals(r, [{ role: 'user', content: '지난 대화 요약: 요약\n\nq' }]);
});

Deno.test('buildHistory: empty summary string not prefixed', () => {
  assertEquals(buildHistory('', [], 'q'), [{ role: 'user', content: 'q' }]);
});

Deno.test('needsSummary', () => {
  assertEquals(needsSummary(30, 10), false);
  assertEquals(needsSummary(31, 10), true);
  assertEquals(needsSummary(5, 0), false);
});

Deno.test('notifyTeacher: posts to telegram', async () => {
  const orig = globalThis.fetch;
  Deno.env.set('TELEGRAM_BOT_TOKEN', 'TKN');
  Deno.env.set('TELEGRAM_CHAT_ID', '42');
  let url = '';
  let body: Record<string, unknown> = {};
  globalThis.fetch = ((u: string, init: RequestInit) => {
    url = u;
    body = JSON.parse(init.body as string);
    return Promise.resolve(new Response('{}', { status: 200 }));
  }) as unknown as typeof fetch;
  try {
    await notifyTeacher('안녕');
    assertEquals(url, 'https://api.telegram.org/botTKN/sendMessage');
    assertEquals(body, { chat_id: '42', text: '안녕' });
  } finally {
    globalThis.fetch = orig;
  }
});

Deno.test('notifyTeacher: never throws (missing env, fetch failure)', async () => {
  const orig = globalThis.fetch;
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    Deno.env.delete('TELEGRAM_BOT_TOKEN');
    Deno.env.delete('TELEGRAM_CHAT_ID');
    let called = false;
    globalThis.fetch = (() => {
      called = true;
      return Promise.reject(new Error('net'));
    }) as unknown as typeof fetch;
    await notifyTeacher('x');
    assertEquals(called, false);
    Deno.env.set('TELEGRAM_BOT_TOKEN', 'T');
    Deno.env.set('TELEGRAM_CHAT_ID', '1');
    await notifyTeacher('x');
    assertEquals(called, true);
  } finally {
    globalThis.fetch = orig;
    console.warn = origWarn;
    Deno.env.delete('TELEGRAM_BOT_TOKEN');
    Deno.env.delete('TELEGRAM_CHAT_ID');
  }
});
