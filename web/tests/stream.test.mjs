import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeChat } from '../stream.js';

const enc = new TextEncoder();
const body = (chunks, failAfter) => ({
  getReader() {
    let i = 0;
    return {
      async read() {
        if (failAfter !== undefined && i >= failAfter) throw new Error('reset');
        if (i >= chunks.length) return { done: true };
        return { done: false, value: enc.encode(chunks[i++]) };
      },
    };
  },
});
const ok = (chunks, failAfter) => async () => ({ ok: true, status: 200, body: body(chunks, failAfter) });
const bad = (status, payload) => async () => ({
  ok: false, status,
  json: async () => { if (payload === undefined) throw new SyntaxError('x'); return payload; },
});
const run = (f, onDelta = () => {}) => consumeChat(f, 'u', {}, {}, onDelta);
const D = (t) => `data: {"type":"delta","text":"${t}"}\n\n`;
const DONE = 'data: {"type":"done","messageId":"m","conversationId":"c","remaining":{}}\n\n';

test('non-2xx JSON with message', async () => {
  const r = await run(bad(429, { error: 'daily_limit', message: '오늘은 다 썼어요' }));
  assert.deepEqual(r, { error: { code: 'daily_limit', message: '오늘은 다 썼어요' } });
});
test('403 not_active without message -> fallback', async () => {
  const r = await run(bad(403, { error: 'not_active' }));
  assert.deepEqual(r.error, { code: 'not_active', message: '지금은 사용할 수 없어요. 강사님께 물어보세요.' });
});
test('403 no_consent without message -> fallback', async () => {
  const r = await run(bad(403, { error: 'no_consent' }));
  assert.equal(r.error.message, '보호자 동의가 확인되면 쓸 수 있어요. 강사님께 물어보세요.');
});
test('401 any body -> auth', async () => {
  assert.deepEqual((await run(bad(401, { msg: 'JWT expired' }))).error, { code: 'auth', message: '다시 로그인해 주세요.' });
  assert.equal((await run(bad(401))).error.code, 'auth');
});
test('non-JSON 502 -> server', async () => {
  assert.deepEqual((await run(bad(502))).error, { code: 'server', message: '잠시 문제가 생겼어요. 다시 해 볼까요?' });
});
test('non-string error code coerced', async () => {
  assert.equal((await run(bad(500, { error: { x: 1 } }))).error.code, 'server');
});
test('2xx stream with done', async () => {
  const got = [];
  const r = await run(ok([D('안'), D('녕') + DONE]), (t) => got.push(t));
  assert.deepEqual(got, ['안', '녕']);
  assert.equal(r.done.messageId, 'm');
});
test('stream ends without done -> network', async () => {
  assert.equal((await run(ok([D('a')]))).error.code, 'network');
});
test('read throws mid-stream -> network', async () => {
  assert.equal((await run(ok([D('a')], 1))).error.code, 'network');
});
test('fetch throws -> network', async () => {
  const r = await run(async () => { throw new TypeError('offline'); });
  assert.deepEqual(r.error, { code: 'network', message: '답변이 끊겼어요. 다시 해 볼까요?' });
});
test('onDelta exceptions propagate', async () => {
  await assert.rejects(run(ok([D('a') + DONE]), () => { throw new Error('boom'); }), /boom/);
});
