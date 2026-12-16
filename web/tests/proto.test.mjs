import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAPTERS, isOlder, checksFor, progress, CMP_ROWS, CELL_MAX, WHY_MAX, CANDS,
  emptyState, normalize, storeKey, loadState, saveState, cmpToText, askUrl,
} from '../proto/model.js';

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };

test('chapters', () => {
  assert.deepEqual(CHAPTERS.map((c) => c.id), ['git', 'parts', 'solder', 'power']);
  assert.deepEqual(CHAPTERS.map((c) => c.no), [1, 2, 3, 4]);
  assert.deepEqual(CHAPTERS.filter((c) => c.ai).map((c) => c.id), ['git', 'parts']);
  assert.equal(CANDS, 3);
  assert.deepEqual(CMP_ROWS.map((r) => r.id), ['volt', 'amp', 'sig', 'size', 'price', 'lib']);
});

test('isOlder: unknown grade is treated as elementary', () => {
  for (const g of [null, undefined, '', 'elem', 'x']) assert.equal(isOlder(g), false);
  assert.equal(isOlder('middle'), true);
  assert.equal(isOlder('high'), true);
});

test('checksFor: teacher check only for elementary', () => {
  const has = (list) => list.some((c) => c.text.includes('강사님'));
  for (const ch of ['solder', 'power']) {
    assert.ok(has(checksFor(ch, 'elem')), `${ch} elem`);
    assert.ok(has(checksFor(ch, null)), `${ch} null`);
    assert.ok(!has(checksFor(ch, 'high')), `${ch} high`);
  }
  assert.ok(checksFor('solder', 'middle').some((c) => c.text.includes('보호자')));
  assert.ok(checksFor('git', 'elem').length >= 4);
  assert.deepEqual(checksFor('nope', 'elem'), []);
  for (const c of CHAPTERS) for (const g of ['elem', 'high']) {
    const l = checksFor(c.id, g).map((x) => x.id);
    assert.equal(new Set(l).size, l.length, `unique ids ${c.id} ${g}`);
  }
});

test('progress counts only items for this grade', () => {
  const s = emptyState();
  const solderElem = checksFor('solder', 'elem');
  s.checks[solderElem[0].id] = true;
  s.checks['zzz'] = true;
  const p = progress(s, 'elem');
  assert.deepEqual(p.solder, { done: 1, total: solderElem.length });
  assert.deepEqual(p.git, { done: 0, total: checksFor('git', 'elem').length });
  // the checked item is the elementary-only teacher check: it does not count for high school
  assert.ok(solderElem[0].text.includes('강사님'));
  assert.equal(progress(s, 'high').solder.done, 0);
  s.checks['sol-glass'] = true;
  assert.equal(progress(s, 'high').solder.done, 1);
  assert.equal(progress(s, 'elem').solder.done, 2);
});

test('normalize: anything becomes a clean state', () => {
  const e = emptyState();
  assert.deepEqual(e.cmp.names, ['', '', '']);
  assert.deepEqual(Object.keys(e.cmp.rows), CMP_ROWS.map((r) => r.id));
  for (const raw of [null, 'x', [], 42, { checks: [], cmp: 'x' }, { cmp: { names: 'a', rows: [] } }]) {
    assert.deepEqual(normalize(raw), e);
  }
  const n = normalize({ checks: { a: true, b: 'yes', c: false }, cmp: { names: ['A', 7], rows: { volt: ['x'.repeat(61), null, 'ok'], bad: ['q'] }, why: 'y'.repeat(201) } });
  assert.deepEqual(n.checks, { a: true });
  assert.deepEqual(n.cmp.names, ['A', '', '']);
  assert.equal(n.cmp.rows.volt[0].length, CELL_MAX);
  assert.deepEqual(n.cmp.rows.volt.slice(1), ['', 'ok']);
  assert.equal('bad' in n.cmp.rows, false);
  assert.equal(n.cmp.why.length, WHY_MAX);
});

test('load / save', () => {
  const s = mem();
  assert.equal(storeKey('u1'), 'rm-proto-u1');
  assert.deepEqual(loadState(s, 'u1'), emptyState());
  const st = emptyState();
  st.checks.x = true;
  st.cmp.names[0] = '정전용량식';
  assert.equal(saveState(s, 'u1', st), true);
  assert.deepEqual(loadState(s, 'u1'), st);
  s.setItem('rm-proto-u2', '{not json');
  assert.deepEqual(loadState(s, 'u2'), emptyState());
  assert.deepEqual(loadState(broken, 'u1'), emptyState());
  assert.equal(saveState(broken, 'u1', st), false);
});

test('cmpToText', () => {
  const c = emptyState().cmp;
  assert.equal(cmpToText(c), '');
  c.names = ['저항식', '', '정전용량식'];
  c.rows.volt = ['3.3~5V', 'zz', '3.3~5.5V'];
  c.why = '녹이 슬지 않아서';
  const t = cmpToText(c);
  assert.ok(t.includes('후보: 저항식 / 정전용량식'));
  assert.ok(t.includes('동작 전압: 3.3~5V / 3.3~5.5V'));
  assert.ok(!t.includes('zz'));
  assert.ok(t.includes('소비 전류: - / -'));
  assert.ok(t.endsWith('고른 이유: 녹이 슬지 않아서'));
});

test('askUrl', () => {
  const u = askUrl('git');
  assert.ok(u.startsWith('/robot/?q='));
  assert.equal(decodeURIComponent(u.slice('/robot/?q='.length)), '[시제품 가이드 · 1장 자료 찾기] ');
  assert.equal(decodeURIComponent(askUrl('parts').split('q=')[1]), '[시제품 가이드 · 2장 부품 고르기] ');
});
