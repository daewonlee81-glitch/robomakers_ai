import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IDLE_MS, LAST_ACTIVE_KEY, withRo, continueLabel, keysToClear, clearOnLogout, lastActive, isIdle, markActive,
  createIdleWatch,
} from '../session.js';

class Store {
  constructor(o = {}) { this.m = new Map(Object.entries(o)); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

test('withRo picks 로 / 으로 by the last syllable', () => {
  assert.equal(withRo('토끼'), '토끼로');
  assert.equal(withRo('하늘'), '하늘로'); // ㄹ 받침 → 로
  assert.equal(withRo('민준'), '민준으로');
  assert.equal(withRo('RM27-01'), 'RM27-01(으)로');
  assert.equal(withRo(' 곰 '), '곰으로');
});

test('continueLabel uses the nickname, then the code, then a generic label', () => {
  assert.equal(continueLabel('토끼', 'RM27-01'), '토끼로 이어서 하기');
  assert.equal(continueLabel('', 'RM27-01'), 'RM27-01(으)로 이어서 하기');
  assert.equal(continueLabel(null, null), '이전 계정으로 이어서 하기');
});

test('logout clears every invent private key and the last-active time, keeps rules-ok and others', () => {
  const s = new Store({
    'rm-invent-private-a1': '{"name":"김하늘","school":"로보초"}',
    'rm-invent-private-b2': '{"name":"x","school":"y"}',
    'rm-rules-ok-s1': '1',
    [LAST_ACTIVE_KEY]: '123',
    'sb-doxvjjdfxgkwyxxrenml-auth-token': '{}',
  });
  assert.deepEqual(keysToClear(s).sort(), [LAST_ACTIVE_KEY, 'rm-invent-private-a1', 'rm-invent-private-b2'].sort());
  clearOnLogout(s);
  assert.deepEqual([...s.m.keys()].sort(), ['rm-rules-ok-s1', 'sb-doxvjjdfxgkwyxxrenml-auth-token']);
});

test('clearOnLogout ignores a blocked storage', () => {
  const bad = { get length() { throw new Error('blocked'); } };
  assert.deepEqual(clearOnLogout(bad), []);
});

test('lastActive / isIdle / markActive', () => {
  const s = new Store();
  assert.equal(lastActive(s), null);
  assert.equal(isIdle(null, 10 * IDLE_MS), false);
  markActive(s, 1000);
  assert.equal(lastActive(s), 1000);
  assert.equal(isIdle(1000, 1000 + IDLE_MS - 1), false);
  assert.equal(isIdle(1000, 1000 + IDLE_MS), true);
  s.setItem(LAST_ACTIVE_KEY, 'garbage');
  assert.equal(lastActive(s), null);
});

test('idle watch: 60 minutes without input → onIdle once; input resets the clock', () => {
  let now = 1000;
  let fired = 0;
  const s = new Store();
  const w = createIdleWatch({ storage: s, now: () => now, onIdle: () => { fired++; } });
  assert.equal(w.check(), false); // no record yet → starts now
  assert.equal(lastActive(s), 1000);
  now = 59 * 60 * 1000;
  w.touch();
  now = 59 * 60 * 1000 + IDLE_MS - 1;
  assert.equal(w.check(), false);
  now += 1;
  assert.equal(w.check(), true);
  assert.equal(fired, 1);
  now += IDLE_MS;
  assert.equal(w.check(), true);
  assert.equal(fired, 1); // only once
});

test('idle watch: touch writes at most once per throttle window unless forced', () => {
  let now = 100_000;
  const s = new Store();
  const w = createIdleWatch({ storage: s, now: () => now, onIdle() {}, throttleMs: 15_000 });
  w.touch();
  assert.equal(lastActive(s), 100_000);
  now += 5_000;
  w.touch();
  assert.equal(lastActive(s), 100_000);
  w.touch(true);
  assert.equal(lastActive(s), 105_000);
  now += 15_000;
  w.touch();
  assert.equal(lastActive(s), 120_000);
});

test('idle watch: activity in another tab (shared storage) keeps this tab signed in', () => {
  let now = 1000;
  let fired = 0;
  const s = new Store();
  const a = createIdleWatch({ storage: s, now: () => now, onIdle: () => { fired++; } });
  const b = createIdleWatch({ storage: s, now: () => now, onIdle() {} });
  a.check();
  now = IDLE_MS - 1000;
  b.touch(); // student keeps typing in tab B
  now = IDLE_MS + 1000;
  assert.equal(a.check(), false);
  assert.equal(fired, 0);
});

test('idle watch: a stale record from an earlier visit fires on the first check', () => {
  const s = new Store({ [LAST_ACTIVE_KEY]: '1000' });
  let fired = 0;
  const w = createIdleWatch({ storage: s, now: () => 1000 + IDLE_MS + 5, onIdle: () => { fired++; } });
  assert.equal(w.check(), true);
  assert.equal(fired, 1);
});
