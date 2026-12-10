import test from 'node:test';
import assert from 'node:assert/strict';
import { createController, titleOf, RETRY_HINT } from '../robot/state.js';

function setup({ stream, lists = [[]] }) {
  const log = [];
  let li = 0;
  const ui = new Proxy({}, { get: (_, k) => (...a) => { log.push([k, ...a]); } });
  const ctl = createController({
    stream,
    fetchList: async () => { const l = lists[Math.min(li++, lists.length - 1)]; return l; },
    ui,
  });
  const has = (k, v) => log.some((e) => e[0] === k && (v === undefined || JSON.stringify(e[1]) === JSON.stringify(v)));
  return { ctl, log, has };
}

test('cut with partial text keeps bubble, restores input, shows retry hint', async () => {
  const { ctl, log, has } = setup({ stream: async (b, on) => { on('부분 '); return { error: { code: 'network', message: 'x' } }; } });
  await ctl.send('내 코드', 'chat');
  assert.ok(has('aiCut'));
  assert.ok(has('restoreInput', '내 코드'));
  assert.ok(has('notice', RETRY_HINT));
  assert.ok(!has('discard'));
  assert.ok(!has('aiModel'));
  assert.equal(ctl.state.streaming, false);
  assert.ok(log.some((e) => e[0] === 'aiText' && e[1] === '부분 '));
});

test('double send is ignored while streaming', async () => {
  let release; let calls = 0;
  const { ctl } = setup({ stream: (b) => { calls++; return new Promise((r) => { release = () => r({ done: { conversationId: 'c1' } }); }); } });
  const p = ctl.send('하나', 'chat');
  assert.equal(await ctl.send('둘', 'chat'), false);
  assert.equal(calls, 1);
  release();
  await p;
  assert.equal(ctl.state.streaming, false);
});

test('new conversation: first send omits id; done adopts id and reloads list', async () => {
  let body;
  const { ctl, has } = setup({
    stream: async (b) => { body = b; return { done: { conversationId: 'c9', remaining: { robot_chat: 1, robot_code: 2 } } }; },
    lists: [[{ id: 'c9', title: 'hi' }]],
  });
  await ctl.send('hi', 'code');
  assert.deepEqual(body, { feature: 'robot_code', text: 'hi' });
  assert.equal(ctl.state.convId, 'c9');
  assert.deepEqual(ctl.state.convs, [{ id: 'c9', title: 'hi' }]);
  assert.ok(has('remaining'));
  await ctl.send('again', 'chat');
  assert.equal(body.conversationId, 'c9');
});

test('done reports the answering model via ui.aiModel', async () => {
  const { ctl, log, has } = setup({ stream: async () => ({ done: { conversationId: 'c1', model: 'claude-haiku-5-5' } }) });
  await ctl.send('hi', 'chat');
  assert.ok(has('aiModel', 'claude-haiku-5-5'));
  assert.equal(log.filter((e) => e[0] === 'aiModel').length, 1);
});

test('cut on first message adopts the server-created conversation when title matches', async () => {
  const text = '가'.repeat(40);
  const { ctl } = setup({
    stream: async (b, on) => { on('a'); return { error: { code: 'network', message: '' } }; },
    lists: [[{ id: 'new1', title: titleOf(text) }, { id: 'old', title: '옛' }]],
  });
  await ctl.send(text, 'chat');
  assert.equal(ctl.state.convId, 'new1');
});

test('cut on first message does not adopt a different newest conversation', async () => {
  const { ctl } = setup({
    stream: async () => ({ error: { code: 'network', message: '' } }),
    lists: [[{ id: 'other', title: '다른 제목' }]],
  });
  await ctl.send('질문', 'chat');
  assert.equal(ctl.state.convId, null);
});

test('non-network error without text discards bubbles, shows hello on a new conversation', async () => {
  const { ctl, has } = setup({ stream: async () => ({ error: { code: 'daily_limit', message: '한도' } }) });
  await ctl.send('q', 'code');
  assert.ok(has('discard') && has('hello') && has('restoreInput', 'q') && has('notice', '한도'));
  assert.ok(!has('aiModel'));
});

test('auth / not_active schedule logout; list failure keeps old list', async () => {
  const a = setup({ stream: async () => ({ error: { code: 'not_active', message: 'm' } }) });
  await a.ctl.send('q', 'chat');
  assert.ok(a.has('logoutSoon'));
  const b = setup({ stream: async () => ({ done: { conversationId: 'c' } }), lists: [null] });
  b.ctl.setList([{ id: 'old', title: 't' }]);
  await b.ctl.send('q', 'chat');
  assert.ok(b.has('listFailed', true));
  assert.equal(b.ctl.state.convs.length, 1);
});

test('empty and over-long text are not sent', async () => {
  let calls = 0;
  const { ctl, has } = setup({ stream: async () => { calls++; return { done: {} }; } });
  assert.equal(await ctl.send('  ', 'chat'), false);
  assert.equal(await ctl.send('a'.repeat(12001), 'chat'), false);
  assert.equal(calls, 0);
  assert.ok(has('notice'));
});
