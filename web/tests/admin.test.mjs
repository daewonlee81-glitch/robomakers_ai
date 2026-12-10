import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGrade, parseRows, MAX_ROWS, pinsToTsv, formatKRW, formatUSD, budgetState,
  kstDayStart, kstMonthStart, kstMonthOf, todayUsage, groupCosts, parseLimitsInput, limitsText,
  settingsPatch, inventionView, errorText, purgeMore, FLAG_SELECT, flagView,
  GRADE_BUTTONS, nextCode, validateStudent, kstDateString,
} from '../admin/model.js';

test('parseGrade accepts Korean and English', () => {
  assert.equal(parseGrade('초등'), 'elem'); assert.equal(parseGrade(' 중등 '), 'middle');
  assert.equal(parseGrade('고등'), 'high'); assert.equal(parseGrade('ELEM'), 'elem');
  assert.equal(parseGrade('middle'), 'middle'); assert.equal(parseGrade('high'), 'high');
  assert.equal(parseGrade('대학'), null); assert.equal(parseGrade(''), null);
});

test('parseRows: tab and comma, header skipped, uppercase code, CRLF', () => {
  const r = parseRows('코드\t별명\t반\t학년군\r\nrm27-01\t바나나\tA반\t초등\r\n\r\nRM27-02,토끼,B반,middle');
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows[0].payload, { code: 'RM27-01', nickname: '바나나', class_name: 'A반', grade_group: 'elem' });
  assert.deepEqual(r.rows[1].payload, { code: 'RM27-02', nickname: '토끼', class_name: 'B반', grade_group: 'middle' });
  assert.ok(r.rows.every((x) => x.errors.length === 0));
  assert.equal(r.valid, true);
});

test('parseRows: validation errors', () => {
  const r = parseRows('x\ta\tA\t초등\nRM27-01\t' + 'ㄱ'.repeat(31) + '\tA\t초등\nRM27-03\ta\tA\t대학\nRM27-04\ta\tA\t초등\nRM27-04\tb\tA\t초등\nRM27-05');
  assert.ok(r.rows[0].errors.length && r.rows[1].errors.length && r.rows[2].errors.length);
  assert.ok(r.rows[4].errors.some((e) => e.includes('겹')));
  assert.ok(r.rows[5].errors.length);
  assert.equal(r.valid, false);
});

test('parseRows: class optional, max 60', () => {
  const ok = parseRows('RM27-01\ta\t\t고등');
  assert.equal(ok.rows[0].errors.length, 0); assert.equal(ok.rows[0].payload.class_name, '');
  const many = Array.from({ length: 61 }, (_, i) => `RM27-${String(i + 1).padStart(2, '0')}\tn\tA\t초등`).join('\n');
  const r = parseRows(many);
  assert.equal(MAX_ROWS, 60); assert.equal(r.tooMany, true); assert.equal(r.valid, false);
  assert.equal(parseRows('').valid, false);
});

test('pinsToTsv', () => {
  const t = pinsToTsv([{ code: 'A1X', pin: '012345' }, { code: 'B1X', error: 'exists' }]);
  assert.equal(t, '코드\tPIN\nA1X\t012345\nB1X\t(만들지 못함: 이미 있는 코드예요)');
});

test('money formatting', () => {
  assert.equal(formatUSD(3.5), '$3.50'); assert.equal(formatUSD(0.000123), '$0.0001');
  assert.equal(formatKRW(40), '약 56,000원'); assert.equal(formatKRW(0), '약 0원');
  assert.equal(formatKRW('1.5'), '약 2,100원');
});

test('budgetState', () => {
  assert.deepEqual(budgetState(32, 40), { pct: 80, level: 'warn' });
  assert.equal(budgetState(10, 40).level, 'ok'); assert.equal(budgetState(50, 40).pct, 100);
  assert.equal(budgetState(50, 40).level, 'over');
  assert.equal(budgetState(5, 0).pct, 0);
});

test('KST boundaries', () => {
  const now = new Date('2027-01-31T15:30:00Z'); // 2027-02-01 00:30 KST
  assert.equal(kstDayStart(now).toISOString(), '2027-01-31T15:00:00.000Z');
  assert.equal(kstMonthStart(now).toISOString(), '2027-01-31T15:00:00.000Z');
  assert.equal(kstMonthOf('2027-01-31T14:59:59Z'), '2027-01');
  assert.equal(kstMonthOf('2027-01-31T15:00:00Z'), '2027-02');
  assert.equal(kstDayStart(new Date('2027-02-01T14:59:00Z')).toISOString(), '2027-01-31T15:00:00.000Z');
});

test('todayUsage counts user, non-blocked, today only', () => {
  const now = new Date('2027-02-01T03:00:00Z');
  const m = (student_id, feature, o = {}) => ({ student_id, feature, role: 'user', blocked: false, created_at: '2027-02-01T01:00:00Z', ...o });
  const u = todayUsage([m('a', 'invent'), m('a', 'invent'), m('a', 'robot_chat'), m('a', 'robot_code', { blocked: true }),
    m('a', 'invent', { role: 'assistant' }), m('a', 'invent', { created_at: '2027-01-31T14:00:00Z' }), m('b', 'robot_code')], now);
  assert.deepEqual(u.a, { invent: 2, robot_chat: 1, robot_code: 0 });
  assert.deepEqual(u.b, { invent: 0, robot_chat: 0, robot_code: 1 });
});

test('groupCosts', () => {
  const now = new Date('2027-02-10T00:00:00Z');
  const msgs = [
    { student_id: 'a', feature: 'invent', cost_usd: '0.5', created_at: '2027-02-02T00:00:00Z' },
    { student_id: 'a', feature: 'moderation', cost_usd: 0.1, created_at: '2027-02-03T00:00:00Z' },
    { student_id: 'b', feature: 'invent', cost_usd: 0.25, created_at: '2027-02-03T00:00:00Z' },
    { student_id: null, feature: 'summary', cost_usd: 0.05, created_at: '2027-02-03T00:00:00Z' },
    { student_id: 'a', feature: 'invent', cost_usd: 1, created_at: '2027-01-20T00:00:00Z' },
  ];
  const g = groupCosts(msgs, [{ month: '2026-12', cost_usd: '3' }, { month: '2027-01', cost_usd: 2 }], now);
  assert.equal(g.thisMonth, '2027-02');
  assert.ok(Math.abs(g.total - 0.9) < 1e-9);
  assert.deepEqual(g.byStudent.map((x) => x.id), ['a', 'b', null]);
  assert.ok(Math.abs(g.byStudent[0].cost - 0.6) < 1e-9);
  assert.deepEqual(g.byFeature.map((x) => x.feature), ['invent', 'moderation', 'summary']);
  assert.deepEqual(g.months.map((x) => x.month), ['2027-01', '2026-12']);
  assert.ok(Math.abs(g.months[0].cost - 3) < 1e-9); // 1 from messages + 2 archive
  assert.ok(g.months.every((x) => x.month !== '2027-02'));
});

test('limits parsing', () => {
  assert.equal(parseLimitsInput('', '', ''), null);
  assert.deepEqual(parseLimitsInput('10', '20', '5'), { invent: 10, robot_chat: 20, robot_code: 5 });
  assert.equal(parseLimitsInput('10', '', '5').error !== undefined, true);
  assert.equal(parseLimitsInput('-1', '2', '3').error !== undefined, true);
  assert.equal(parseLimitsInput('1.5', '2', '3').error !== undefined, true);
  assert.equal(limitsText(null), '기본값'); assert.equal(limitsText({ invent: 1, robot_chat: 2, robot_code: 3 }), '1 / 2 / 3');
});

test('settingsPatch validates form', () => {
  const f = { invent: '30', robot_chat: '60', robot_code: '15', start: '7', end: '23', budget: '40', maxChars: '12000', haiku: ' h ', sonnet: 's' };
  assert.deepEqual(settingsPatch(f), { daily_limits: { invent: 30, robot_chat: 60, robot_code: 15 }, hours: { start: 7, end: 23 }, monthly_budget_usd: 40, max_input_chars: 12000, models: { haiku: 'h', sonnet: 's' } });
  assert.ok(settingsPatch({ ...f, start: '23', end: '7' }).error);
  assert.ok(settingsPatch({ ...f, end: '25' }).error);
  assert.ok(settingsPatch({ ...f, budget: 'x' }).error);
  assert.ok(settingsPatch({ ...f, maxChars: '500' }).error);
  assert.ok(settingsPatch({ ...f, haiku: ' ' }).error);
  assert.ok(settingsPatch({ ...f, invent: '-3' }).error);
});

test('inventionView lists steps with text and ai feedback', () => {
  const v = inventionView({ title: '화분', data: { sMotive: '동기글', motive: '', idea: '아이디어', prior: [{ name: 'A', diff: 'B' }], verdict: '결론', kw: 'k' }, ai: { sMotive: '좋아요', motive: '피드백만' } });
  assert.equal(v.title, '화분');
  const s = (id) => v.steps.find((x) => x.id === id);
  assert.equal(s('sMotive').text, '동기글'); assert.equal(s('sMotive').ai, '좋아요');
  assert.equal(s('idea').text, '아이디어');
  assert.ok(s('search').text.includes('A') && s('search').text.includes('결론'));
  assert.equal(s('motive').ai, '피드백만');
  assert.ok(v.steps.every((x) => x.id !== 'done' && x.id !== 'sumDone'));
  assert.deepEqual(inventionView(null).steps, []);
});

test('errorText', () => {
  assert.equal(errorText(403, { message: 'x' }), '강사 계정으로 로그인해 주세요');
  assert.equal(errorText(400, { message: '한도가 이상해요' }), '한도가 이상해요');
  assert.equal(errorText(500, null), '잠시 문제가 생겼어요. 다시 해 보세요.');
});

test('purgeMore', () => {
  assert.equal(purgeMore({ students: 20, removed: 3 }), true);
  assert.equal(purgeMore({ students: 5, removed: 3 }), false);
  assert.equal(purgeMore(null), false);
});

test('flags query embeds the flagged message through flags.message_id', () => {
  assert.match(FLAG_SELECT, /messages\(content,feature,created_at\)/);
  assert.match(FLAG_SELECT, /students\(code\)/);
});

test('flagView shows the flagged text with the feature label', () => {
  const v = flagView({ direction: 'input', reason: '욕설', students: { code: 'RM27-01' }, messages: { content: '<b>나쁜 말</b>', feature: 'robot_chat' } });
  assert.deepEqual(v, { code: 'RM27-01', direction: '입력', feature: '로봇 질문', content: '<b>나쁜 말</b>', hasContent: true, reason: '욕설' });
  const o = flagView({ direction: 'output', reason: 'x', students: null, messages: { content: '답', feature: 'invent' } });
  assert.equal(o.direction, '답변');
  assert.equal(o.feature, '발명 노트');
  assert.equal(o.code, '(삭제된 학생)');
});

test('flagView without a message (deleted / null message_id)', () => {
  const v = flagView({ direction: 'input', reason: 'r', students: { code: 'A' }, messages: null });
  assert.equal(v.content, '(내용 없음)');
  assert.equal(v.hasContent, false);
  assert.equal(v.feature, '-');
});

test('parseGrade new forms', () => {
  const cases = { 초4: 'elem', 초등4: 'elem', 중2: 'middle', 중2학년: 'middle', 고1: 'high', '4학년': 'elem', '6학년': 'elem', '7학년': null, 중: 'middle', 대학: null, 중4: null, '중 2': 'middle', 초7: null, 초: 'elem', 고: 'high', 초등: 'elem', 중등: 'middle', 고등: 'high', elem: 'elem' };
  for (const [k, v] of Object.entries(cases)) assert.equal(parseGrade(k), v, k);
  assert.deepEqual([...GRADE_BUTTONS], ['초4', '초5', '초6', '중1', '중2', '중3', '고1', '고2', '고3']);
});

test('parseRows spaces', () => {
  const a = parseRows('TEST1 승훈킹 4반 4학년');
  assert.deepEqual(a.rows[0].errors, []);
  assert.deepEqual(a.rows[0].payload, { code: 'TEST1', nickname: '승훈킹', class_name: '4반', grade_group: 'elem' });
  const b = parseRows('RM27-03 바나나 월요일 A반 초5');
  assert.equal(b.rows[0].payload.class_name, '월요일 A반'); assert.equal(b.rows[0].payload.grade_group, 'elem');
  const c = parseRows('rm27-04 키위 중1');
  assert.deepEqual(c.rows[0].payload, { code: 'RM27-04', nickname: '키위', class_name: '', grade_group: 'middle' });
  const d = parseRows('RM27-05\t토끼\t월요일 A반\t초등');
  assert.equal(d.rows[0].payload.class_name, '월요일 A반');
});

test('nextCode', () => {
  assert.equal(nextCode([]), 'RM27-01');
  assert.equal(nextCode(['RM27-01', 'RM27-09', 'TEST1']), 'RM27-10');
  assert.equal(nextCode(['RM27-99']), 'RM27-100');
  assert.equal(nextCode(['ABC']), 'RM27-01');
});

test('validateStudent', () => {
  const ok = { code: 'RM27-01', nickname: '바나나', class_name: 'A반', grade_group: 'elem' };
  assert.deepEqual(validateStudent(ok), {});
  assert.ok(validateStudent({ ...ok, code: 'a b' }).code);
  assert.equal(validateStudent({ ...ok, nickname: '' }).nickname, '별명을 적어 주세요');
  assert.equal(validateStudent({ ...ok, grade_group: null }).grade, '학년을 골라 주세요');
  assert.equal(validateStudent({ ...ok, nickname: 'ㄱ'.repeat(31) }).nickname, '별명은 30자까지예요');
  assert.equal(validateStudent({ ...ok, class_name: 'a'.repeat(51) }).class_name, '반 이름은 50자까지예요');
  assert.deepEqual(validateStudent({ ...ok, code: ' rm27-01 ' }), {});
});

test('kstDateString', () => {
  assert.equal(kstDateString(new Date('2026-12-10T15:30:00Z')), '2026-12-11');
  assert.equal(kstDateString(new Date('2026-12-10T14:59:00Z')), '2026-12-10');
});
