import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STEPS, SAMPLE, BLANK, AI_STEPS, freshState, privateKey, splitPrivate, savePayload,
  stateFromRow, isConflict, figurePath, sumSheet, sheet, fileHtml, plain, md,
  remainingText, meterPct, filled, fileName, HAND, applyEdit, formState,
} from '../invent/model.js';

const filledState = () => Object.assign(freshState(BLANK), {
  title: '물 <알림> 화분', field: '환경·에너지', grade: '6학년', name: '김하늘', school: '로보초등학교',
  sMotive: '동기 요약', idea: '아이디어', kw: '화분 수분', verdict: '정리',
  prior: [{ no: '10-1', name: '급수 화분', diff: '크다' }],
  motive: '동기', purpose: '목적', origin: '독창성', content: '구조', process: '과정', effect: '효과', refs: '책',
});

test('SAMPLE and BLANK have no teacher field', () => {
  assert.equal('teacher' in SAMPLE, false);
  assert.equal('teacher' in BLANK, false);
  assert.equal(SAMPLE.sample, true);
  assert.equal(BLANK.sample, false);
});

test('freshState deep-copies so edits never leak into BLANK/SAMPLE', () => {
  const a = freshState(BLANK);
  a.prior.push({ no: '', name: 'x', diff: '' });
  assert.equal(BLANK.prior.length, 0);
  const s = freshState(SAMPLE);
  s.prior[0].name = 'changed';
  assert.notEqual(SAMPLE.prior[0].name, 'changed');
});

test('AI feedback steps are exactly the writing steps plus sumDone and done', () => {
  assert.deepEqual(AI_STEPS, ['sMotive', 'idea', 'search', 'motive', 'purpose', 'origin',
    'content', 'process', 'effect', 'sumDone', 'done']);
  for (const id of AI_STEPS) assert.ok(STEPS.some((s) => s.id === id), id);
});

test('privateKey and figurePath formats', () => {
  assert.equal(privateKey('abc'), 'rm-invent-private-abc');
  assert.equal(figurePath('stu', 'inv', 'sImg'), 'stu/inv/sImg.jpg');
  assert.equal(figurePath('stu', 'inv', 'img'), 'stu/inv/img.jpg');
  assert.throws(() => figurePath('stu', 'inv', 'other'));
});

test('splitPrivate keeps name/school local and strips teacher, ai, sample', () => {
  const st = Object.assign(filledState(), { teacher: '박선생', ai: { motive: 'x' }, sample: false });
  const { data, priv } = splitPrivate(st);
  assert.deepEqual(priv, { name: '김하늘', school: '로보초등학교' });
  for (const k of ['name', 'school', 'teacher', 'ai', 'sample']) assert.equal(k in data, false, k);
  assert.equal(data.title, '물 <알림> 화분');
  assert.equal(data.grade, '6학년');
  assert.deepEqual(data.prior, st.prior);
  assert.equal(st.name, '김하늘', 'input is not mutated');
});

test('savePayload builds the save_invention rpc arguments', () => {
  const st = filledState();
  st.title = '  화분  ';
  const p = savePayload('id-1', st, null);
  assert.deepEqual(Object.keys(p).sort(), ['p_data', 'p_expected', 'p_id', 'p_title']);
  assert.equal(p.p_id, 'id-1');
  assert.equal(p.p_title, '화분');
  assert.equal(p.p_expected, null);
  assert.equal('name' in p.p_data, false);
  assert.equal('school' in p.p_data, false);
  assert.equal(savePayload('id-1', st, '2026-12-10T01:00:00Z').p_expected, '2026-12-10T01:00:00Z');
  assert.equal(JSON.stringify(p).includes('김하늘'), false);
});

test('stateFromRow merges server data with local private fields', () => {
  const row = { id: 'r1', data: { title: 'T', motive: 'M', at: 'motive', prior: null, name: 'leak', teacher: 'leak' } };
  const st = stateFromRow(row, { name: '김하늘', school: '로보초' });
  assert.equal(st.sample, false);
  assert.equal(st.title, 'T');
  assert.equal(st.motive, 'M');
  assert.equal(st.at, 'motive');
  assert.deepEqual(st.prior, []);
  assert.equal(st.name, '김하늘');
  assert.equal(st.school, '로보초');
  assert.equal('teacher' in st, false);
  assert.equal(stateFromRow({ data: { at: 'nope' } }, {}).at, 'info');
  assert.equal(stateFromRow({ data: null }, null).name, '');
});

test('isConflict looks for "conflict" in the error message', () => {
  assert.equal(isConflict({ message: 'conflict' }), true);
  assert.equal(isConflict({ message: 'P0001: Conflict on save' }), true);
  assert.equal(isConflict({ message: 'network' }), false);
  assert.equal(isConflict(null), false);
});

test('info completeness still checks title + name + school only', () => {
  const st = freshState(BLANK);
  Object.assign(st, { title: 'a', name: 'b' });
  assert.equal(filled(st, 0), false);
  st.school = 'c';
  assert.equal(filled(st, 0), true);
});

test('preview: empty teacher cell shows grey handwriting note, not the red empty mark', () => {
  const html = sheet(freshState(BLANK), { forFile: false, cur: 'info' });
  const teacherCell = html.split('<th>지도 교사</th>')[1].split('</td>')[0];
  assert.ok(teacherCell.includes(`<span class="hand">${HAND}</span>`));
  assert.equal(teacherCell.includes('empty'), false);
  assert.equal(HAND, '출력 후 손으로 적어요');
  assert.ok(sumSheet(freshState(BLANK), { forFile: false, cur: 'info' }).includes(HAND));
});

test('file exports keep teacher cell empty and include name and school', () => {
  const st = filledState();
  for (const kind of ['sum', 'exp']) {
    const h = fileHtml(st, kind, {});
    assert.ok(h.includes('<th>지도 교사</th><td></td>'), kind);
    assert.ok(h.includes('김하늘') && h.includes('로보초등학교'), kind);
    assert.equal(h.includes(HAND), false);
    assert.ok(h.includes('물 &lt;알림&gt; 화분'), 'escaped');
    const m = md(st, kind);
    assert.ok(m.includes('| 지도 교사 |  |'), kind);
    assert.ok(m.includes('| 이름 | 김하늘 |'), kind);
    const p = plain(st, kind);
    assert.ok(p.includes('이름: 김하늘  지도 교사: \n'), kind);
    assert.ok(p.includes('학교: 로보초등학교'), kind);
    assert.equal(/teacher|undefined/.test(h + m + p), false, kind);
  }
});

test('sheets never emit inline style attributes', () => {
  const st = filledState();
  st.sImg = 'a/b/sImg.jpg';
  st.img = 'a/b/img.jpg';
  const all = [
    sumSheet(st, { forFile: false, cur: 'search' }), sheet(st, { forFile: false, cur: 'content' }),
    sumSheet(freshState(BLANK), { forFile: false, cur: 'search' }),
  ].join('');
  assert.equal(all.includes('style='), false);
});

test('preview images are placeholders filled later; file images use given data URLs', () => {
  const st = filledState();
  st.sImg = 'a/b/sImg.jpg';
  st.img = 'a/b/img.jpg';
  const pv = sumSheet(st, { forFile: false, cur: 'idea' });
  assert.ok(pv.includes('<img data-fig="sImg" alt="구상도">'));
  assert.equal(pv.includes('a/b/sImg.jpg'), false, 'storage path is never used as src');
  const f = fileHtml(st, 'exp', { img: 'data:image/jpeg;base64,AAA' });
  assert.ok(f.includes('<img src="data:image/jpeg;base64,AAA" alt="작품 구조 그림">'));
  const g = fileHtml(st, 'exp', {});
  assert.equal(g.includes('<img'), false, 'missing data URL → image omitted');
});

test('preview highlights current step; file output does not', () => {
  const st = filledState();
  assert.ok(sheet(st, { forFile: false, cur: 'motive' }).includes('class="on"'));
  assert.equal(fileHtml(st, 'exp', {}).includes('class="on"'), false);
});

test('fileName strips unsafe characters', () => {
  const st = freshState(BLANK);
  st.title = 'a/b:c*?"<>|d';
  assert.equal(fileName(st, 'sum', 'doc'), 'abcd_작품요약서.doc');
  assert.equal(fileName(freshState(BLANK), 'exp', 'md'), '작품설명서_작품설명서.md');
});

test('remainingText and meterPct', () => {
  assert.equal(remainingText(7), '오늘 남은 피드백: 7번');
  assert.equal(remainingText(undefined), '');
  const s = STEPS.find((x) => x.id === 'sMotive');
  const st = freshState(BLANK);
  assert.equal(meterPct(st, s), 0);
  st.sMotive = 'a'.repeat(30);
  assert.equal(meterPct(st, s), 50);
  st.sMotive = 'a'.repeat(300);
  assert.equal(meterPct(st, s), 100);
  assert.equal(meterPct(st, STEPS.find((x) => x.id === 'refs')), 100);
});

// ---- save queue (createSaveQueue) ----
import { createSaveQueue } from '../invent/model.js';

const noTimers = { set: () => 1, clear: () => {} }; // timers never fire; tests call flush()/settle()
function deferred() { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; }
function makeQueue(rpc, extra = {}) {
  const calls = [];
  const q = createSaveQueue({
    rpc: (args) => { calls.push(args); return rpc(args, calls.length); },
    payload: (at) => ({ p_id: 'w1', p_expected: at }),
    timers: noTimers,
    ...extra,
  });
  return { q, calls };
}

test('queue: first save sends p_expected null, then the returned updated_at', async () => {
  let n = 0;
  const { q, calls } = makeQueue(async () => ({ data: `t${++n}`, error: null }));
  q.mark(); await q.flush();
  q.mark(); await q.flush();
  assert.deepEqual(calls.map((c) => c.p_expected), [null, 't1']);
  assert.equal(q.lastAt, 't2');
  assert.equal(q.unsaved, false);
});

test('queue: conflict stops further saves', async () => {
  let conflicts = 0;
  const { q, calls } = makeQueue(async () => ({ data: null, error: { message: 'conflict' } }), { onConflict: () => conflicts++ });
  q.mark(); await q.flush();
  assert.equal(q.stopReason, 'conflict');
  assert.equal(conflicts, 1);
  assert.equal(q.unsaved, false, 'no edits after the conflict yet');
  assert.equal(q.mark(), false, 'mark refuses while stopped');
  await q.flush();
  assert.equal(calls.length, 1, 'no second rpc');
  assert.equal(q.unsaved, true, 'edit after cancelling counts as unsaved');
  assert.equal(await q.settle(), false);
});

test('queue: an edit during an in-flight save is sent with the new updated_at', async () => {
  const first = deferred();
  const { q, calls } = makeQueue((args, i) => (i === 1 ? first.p : Promise.resolve({ data: 't2', error: null })));
  q.mark();
  const f1 = q.flush();
  await Promise.resolve();
  assert.equal(calls.length, 1);
  q.mark(); // student keeps typing while the first save is in flight
  const f2 = q.flush();
  first.resolve({ data: 't1', error: null });
  await Promise.all([f1, f2]);
  assert.deepEqual(calls.map((c) => c.p_expected), [null, 't1']);
  assert.equal(q.lastAt, 't2');
  assert.equal(q.dirty, false);
});

test('queue: a failed flush makes the new-work guard return false, success makes it true', async () => {
  let fail = true;
  const errs = [];
  const { q } = makeQueue(async () => (fail ? { data: null, error: { message: 'Failed to fetch' } } : { data: 't1', error: null }), { onError: (e) => errs.push(e) });
  q.mark();
  assert.equal(await q.settle(), false);
  assert.equal(q.dirty, true, 'still dirty for retry');
  assert.equal(q.stopReason, null, 'network error is not a conflict');
  assert.equal(errs.length, 1);
  fail = false;
  assert.equal(await q.settle(), true);
  assert.equal(q.lastAt, 't1');
});

test('queue: a thrown rpc error is treated like a network failure', async () => {
  const { q } = makeQueue(async () => { throw new Error('offline'); });
  q.mark();
  assert.equal(await q.settle(), false);
  assert.equal(q.dirty, true);
});

test('queue: reset ignores a stale response from the previous work', async () => {
  const d = deferred();
  const { q } = makeQueue(() => d.p);
  q.mark();
  const f = q.flush();
  await Promise.resolve();
  q.reset(null); // 새 작품 시작
  d.resolve({ data: 'old', error: { message: 'conflict' } });
  await f;
  assert.equal(q.lastAt, null);
  assert.equal(q.stopReason, null);
  q.reset('t9');
  assert.equal(q.lastAt, 't9');
});

test('queue: load stop blocks saving; guard passes only if nothing was edited', async () => {
  const { q, calls } = makeQueue(async () => ({ data: 't', error: null }));
  q.stop('load');
  assert.equal(await q.settle(), true);
  q.mark();
  await q.flush();
  assert.equal(calls.length, 0);
  assert.equal(await q.settle(), false);
});

// ---- 예시 작품에서 첫 입력 (Important #5) ----

test('first edit on the SAMPLE starts a BLANK notebook with only that edit', () => {
  const sample = freshState(SAMPLE);
  sample.at = 'motive';
  const r = applyEdit(sample, (s) => { s.title = '내 발명'; });
  assert.equal(r.fresh, true);
  assert.equal(r.st.sample, false);
  assert.equal(r.st.title, '내 발명');
  assert.equal(r.st.at, 'motive'); // stays on the step being edited
  const { title, at, sample: _s, ...rest } = r.st;
  const { title: _t, at: _a, sample: _b, ...blankRest } = BLANK;
  assert.deepEqual(rest, blankRest); // no example paragraph survives
  for (const k of ['sMotive', 'idea', 'motive', 'purpose', 'origin', 'content', 'process', 'effect', 'refs', 'verdict', 'kw']) {
    assert.equal(r.st[k], '', k);
  }
  assert.deepEqual(r.st.prior, []);
  // the example's private fields are not carried over (nothing to write to localStorage)
  assert.deepEqual(splitPrivate(r.st).priv, { name: '', school: '' });
  // what would be saved contains only the student's edit
  const p = savePayload('i-new', r.st, null);
  assert.equal(p.p_title, '내 발명');
  assert.equal(JSON.stringify(p.p_data).includes('화분'), false);
  // the sample itself is untouched
  assert.equal(SAMPLE.title, '물 줄 때를 알려 주는 똑똑한 화분 받침');
});

test('first edit of a private field on the SAMPLE keeps only what the student typed', () => {
  const r = applyEdit(freshState(SAMPLE), (s) => { s.name = '이'; });
  assert.deepEqual(splitPrivate(r.st).priv, { name: '이', school: '' });
  assert.equal(r.st.title, '');
});

test('edits on the student\'s own work apply in place', () => {
  const own = Object.assign(freshState(BLANK), { title: 'a' });
  const r = applyEdit(own, (s) => { s.motive = '동기'; });
  assert.equal(r.fresh, false);
  assert.equal(r.st, own);
  assert.equal(own.motive, '동기');
  assert.equal(own.title, 'a');
});

test('a structural edit (add prior row) on the SAMPLE does not keep the example rows', () => {
  const r = applyEdit(freshState(SAMPLE), (s) => s.prior.push({ no: '', name: '', diff: '' }));
  assert.equal(r.st.prior.length, 1);
  assert.equal(r.st.prior[0].name, '');
});

test('formState: the SAMPLE shows blank inputs, own work shows itself; blank form cannot be mutated', () => {
  const f = formState(freshState(SAMPLE));
  assert.equal(f.title, '');
  assert.equal(f.name, '');
  assert.deepEqual(f.prior, []);
  assert.throws(() => { 'use strict'; f.prior.push(1); });
  const own = freshState(BLANK);
  assert.equal(formState(own), own);
});
