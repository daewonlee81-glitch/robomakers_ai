import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STEPS, SAMPLE, BLANK, AI_STEPS, freshState, privateKey, splitPrivate, savePayload,
  stateFromRow, isConflict, figurePath, sumSheet, sheet, fileHtml, plain, md,
  remainingText, meterPct, filled, fileName, HAND,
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
