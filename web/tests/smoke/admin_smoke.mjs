const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/npm-tools/node_modules/playwright/index.mjs');
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Run: node web/tests/smoke/admin_smoke.mjs  (needs playwright + google-chrome; see README.md)
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]);
  if (u.endsWith('/')) u += 'index.html';
  const f = path.join(WEB, u);
  if (!f.startsWith(WEB) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  r.end(fs.readFileSync(f));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
import { readFileSync } from 'node:fs';
const CSP = readFileSync(new URL('../../../netlify.toml', import.meta.url), 'utf8').match(/Content-Security-Policy = "([^"]+)"/)[1]; // real netlify CSP
const STUB = fs.readFileSync(path.join(HERE, 'admin_stub_app.js'), 'utf8');
const B = `http://127.0.0.1:${server.address().port}`;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ctx = await b.newContext({ permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();
const errs = [];
pg.on('console', (m) => { if ((m.type() === 'error' && !/Failed to load resource: the server responded with a status of (400|403|500)/.test(m.text())) || /Content Security Policy/.test(m.text())) errs.push(m.text()); });
pg.on('pageerror', (e) => errs.push('pageerror ' + e.message));
let dialogs = 0;
pg.on('dialog', (d) => { dialogs++; d.dismiss(); });
await pg.route('**/fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
await pg.route(`${B}/app.js`, (r) => r.fulfill({ contentType: 'text/javascript', body: STUB }));
await pg.route(`${B}/admin/`, async (r) => { const res = await r.fetch(); r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } }); });
// stubbed admin function
const sent = [];
let mode = {};
await pg.route('**/functions/v1/admin', async (r) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
  if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
  const body = r.request().postDataJSON();
  sent.push({ body, auth: r.request().headers().authorization, apikey: r.request().headers().apikey });
  const J = (status, o) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(o) });
  if (mode.forbidden) return J(403, { error: 'forbidden', message: '강사만 쓸 수 있어요.' });
  switch (body.action) {
    case 'create_students':
      if (mode.createError) return J(200, body.rows.map((x) => ({ code: x.code, error: mode.createError })));
      if (mode.track) await pg.evaluate((rows) => window.__data.students.push(...rows.map((x) => ({ id: 'new-' + x.code, code: x.code, nickname: x.nickname, class_id: 'c1', grade_group: x.grade_group, role: 'student', active: true, consent_on: null, daily_limits: null }))), body.rows);
      return J(200, body.rows.map((x, i) => (i === 1 ? { code: x.code, error: 'exists' } : { code: x.code, pin: '00' + (1234 + i) })));
    case 'set_consent': if (mode.consentDelay) await new Promise((r) => setTimeout(r, mode.consentDelay)); return mode.consent500 ? J(500, { error: 'server', message: 'x' }) : J(200, { ok: true });
    case 'reset_pin': return J(200, { pin: '048213' });
    case 'update_settings': return mode.badSettings ? J(400, { error: 'bad_request', field: 'hours', message: '요청 내용이 올바르지 않아요.' }) : J(200, { settings: { ...body.patch, daily_limits: body.patch.daily_limits } });
    case 'purge_storage': mode.purges = (mode.purges ?? 0) + 1; return J(200, { students: mode.purges < 3 ? 20 : 4, removed: 5 });
    default: return J(200, { ok: true });
  }
});
const T_flagSelect = () => pg.evaluate(() => window.__t.queries.some(([tb, f]) => tb === 'flags' && f.some((x) => x[0] === 'select' && /messages\(content,feature,created_at\)/.test(x[1]))));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const last = () => sent.at(-1)?.body;

await pg.goto(`${B}/admin/`);
await pg.waitForSelector('#studentRows tr td:nth-child(2)');
ok((await pg.textContent('h1')) === '로보메이커스 AI · 강사', 'header title');
ok((await pg.$$('#studentRows tr')).length === 2, 'two students listed');
ok((await pg.inputValue('#addCode')) === 'RM27-03', 'add card: suggested code is the next number');
ok((await pg.textContent('#studentRows tr:first-child')).includes('<img'), 'nickname shown as text');
ok((await pg.evaluate(() => window.__xss)) === undefined, 'no XSS from nickname');
let t = (await pg.textContent('#studentRows tr:first-child')).replace(/\s+/g, ' ');
ok(t.includes('월요일 A반') && t.includes('초등') && t.includes('활성') && t.includes('없음') && t.includes('기본값'), 'row 1 fields');
const nums = await pg.$$eval('#studentRows tr:first-child td.num', (e) => e.map((x) => x.textContent));
ok(nums.join() === '1,0,1', 'today usage 발명1 질문0 코드1 (' + nums + ')');
const nums2 = await pg.$$eval('#studentRows tr:nth-child(2) td.num', (e) => e.map((x) => x.textContent));
ok(nums2.join() === '0,0,0', 'blocked / old messages not counted');
t = await pg.textContent('#studentRows tr:nth-child(2)');
ok(t.includes('정지') && t.includes('2026-12-01') && t.includes('1 / 2 / 3'), 'row 2 suspended, consent, limits');

// bulk add
await pg.click('#bulkToggle');
await pg.fill('#bulkText', '코드\t별명\t반\t학년군\nrm27-10\t하나\tB반\t초등\nrm27-11\t둘\tB반\t중등\nbad\tx\t\t대학');
await pg.click('#bulkPreview');
ok(await pg.isDisabled('#bulkCreate'), 'create disabled with invalid row');
ok((await pg.textContent('#bulkPreviewBox')).includes('학년군은'), 'validation message shown');
await pg.fill('#bulkText', 'rm27-10\t하나\tB반\t초등\nrm27-11,둘,B반,middle');
await pg.click('#bulkPreview');
ok(!(await pg.isDisabled('#bulkCreate')), 'create enabled when valid');
await pg.click('#bulkCreate');
await pg.waitForSelector('#pinResults:not([hidden])');
ok(last().action === 'create_students' && last().rows.length === 2 && last().rows[0].code === 'RM27-10' && last().rows[1].grade_group === 'middle', 'create_students body');
ok(sent.at(-1).auth === 'Bearer tok' && !!sent.at(-1).apikey, 'bearer + apikey headers');
t = await pg.textContent('#pinTable');
ok(t.includes('001234') && t.includes('이미 있는 코드'), 'PIN table shows pin and error');
ok((await pg.textContent('#pinResults')).includes('한 번만'), 'one-time PIN warning');
await pg.click('#pinCopy');
ok((await pg.evaluate(() => navigator.clipboard.readText())) === '코드\tPIN\nRM27-10\t001234\nRM27-11\t(만들지 못함: 이미 있는 코드예요)', 'tab-separated copy');
await pg.click('#pinClose');
ok(await pg.isHidden('#pinResults'), 'PIN box closes');
ok((await pg.inputValue('#bulkText')) === '', 'pasted text cleared');

// row actions
await pg.click('#studentRows tr:first-child >> text=PIN 초기화');
ok(await pg.isVisible('#dlg'), 'confirm is an in-page dialog');
await pg.click('#dlgOk');
await pg.waitForFunction(() => document.getElementById('dlgTitle').textContent === 'PIN 초기화 완료');
ok((await pg.textContent('#newPin')) === '048213', 'new PIN shown once');
await pg.click('#dlgOk');
await pg.click('#studentRows tr:first-child >> text=정지');
await pg.waitForFunction(() => window.__t.queries.length > 0);
ok(last().action === 'set_active' && last().active === false && last().student_id === 's1', 'set_active false');
await pg.click('#studentRows tr:nth-child(2) >> button:text-is("해제")');
await pg.waitForTimeout(200);
ok(last().action === 'set_active' && last().active === true, 'set_active true');
await pg.click('#studentRows tr:first-child >> text=동의일');
await pg.fill('#consentInp', '2026-12-10');
await pg.click('#dlgOk');
await pg.waitForFunction(() => true);
await pg.waitForTimeout(200);
ok(last().action === 'set_consent' && last().consent_on === '2026-12-10', 'set_consent');
await pg.click('#studentRows tr:first-child >> button:text-is("한도")');
await pg.fill('#dlgBody input >> nth=0', '5');
await pg.click('#dlgOk');
ok((await pg.textContent('#dlgErr')).includes('세 칸'), 'partial limits rejected in dialog');
await pg.fill('#dlgBody input >> nth=1', '6'); await pg.fill('#dlgBody input >> nth=2', '7');
await pg.click('#dlgOk'); await pg.waitForTimeout(200);
ok(last().action === 'set_limits' && JSON.stringify(last().daily_limits) === '{"invent":5,"robot_chat":6,"robot_code":7}', 'set_limits 3 numbers');
await pg.click('#studentRows tr:nth-child(2) >> button:text-is("한도")');
for (const i of [0, 1, 2]) await pg.fill(`#dlgBody input >> nth=${i}`, '');
await pg.click('#dlgOk'); await pg.waitForTimeout(200);
ok(last().action === 'set_limits' && last().daily_limits === null, 'set_limits default null');
await pg.click('#studentRows tr:first-child >> button:text-is("삭제")');
await pg.click('#dlgCancel');
ok(!sent.some((s) => s.body.action === 'delete_student'), 'cancelled delete sends nothing');
await pg.click('#studentRows tr:first-child >> button:text-is("삭제")');
await pg.click('#dlgOk'); await pg.waitForTimeout(200);
ok(last().action === 'delete_student' && last().student_id === 's1', 'delete after confirm');
ok(dialogs === 0, 'no window.confirm/alert');

// chats
await pg.click('#tab-chats');
await pg.selectOption('#chatStudent', 's1');
await pg.waitForSelector('#inventBox .step');
t = await pg.textContent('#inventBox');
ok(t.includes('<b>화분</b>') && t.includes('AI 피드백') && t.includes('<i>좋아요</i>') && t.includes('<script>'), 'invention read-only as text with AI 피드백');
ok((await pg.evaluate(() => window.__xss)) === undefined, 'no XSS from invention');
await pg.click('#convList button');
await pg.waitForSelector('.m');
ok((await pg.$$('.m')).length === 6 && (await pg.$$('.m.blocked')).length === 2, 'only user/assistant, blocked marked');
const labels = await pg.$$eval('#convMsgs .ai-model', (es) => es.map((e) => e.textContent));
ok(JSON.stringify(labels) === JSON.stringify(['Claude Sonnet 5.5', 'my-odd-model', 'Claude Haiku 5.5']), 'model name under every assistant reply (odd id verbatim, null none, blocked shown): ' + JSON.stringify(labels));
const edges = await pg.$eval('#convMsgs .ai-model', (e) => ({ l: e.getBoundingClientRect().right, b: e.parentElement.getBoundingClientRect().right - parseFloat(getComputedStyle(e.parentElement).paddingRight), ta: getComputedStyle(e).textAlign, parentIsAi: e.parentElement.classList.contains('assistant') }));
ok(edges.parentIsAi && Math.abs(edges.l - edges.b) <= 4 && edges.ta === 'right', 'model label sits inside the AI bubble, right edge on its inner (padding) edge (' + JSON.stringify(edges) + ')');
const bl = await pg.$eval('.m.blocked', (e) => getComputedStyle(e, '::before').content);
ok(bl.includes('차단됨'), 'blocked label');

// cost
await pg.click('#tab-cost');
await pg.waitForFunction(() => document.getElementById('costTotal').textContent !== '—');
t = await pg.textContent('#costTotal');
ok(t.includes('$3.60') && t.includes('약 5,040원') && t.includes('$4.00'), 'cost total + KRW + budget (' + t + ')');
ok(await pg.$eval('#meterFill', (e) => e.style.width) === '90%', 'meter width via CSSOM');
ok(await pg.$eval('#meterFill', (e) => e.classList.contains('warn')), 'warn level');
t = await pg.textContent('#costFeatures');
ok(t.includes('검사(내부)') && t.includes('발명 노트'), 'internal rows by feature');
ok((await pg.textContent('#costStudents')).includes('RM27-01'), 'per-student table');
t = await pg.textContent('#costMonths');
ok(t.includes('2020년 3월') && t.includes('2020년 2월') && t.includes('$2.00'), 'past months incl. archive');

// flags
await pg.click('#tab-flags');
await pg.waitForSelector('#flagRows tr td:nth-child(2)');
t = await pg.textContent('#flagRows');
ok(t.includes('<u>욕설</u>') && t.includes('RM27-01') && t.includes('입력') && t.includes('답변'), 'flags as text');
ok(await T_flagSelect(), 'flags query embeds messages(content,feature,created_at)');
t = await pg.textContent('#flagRows tr:first-child');
ok(t.includes('<img src=x onerror=window.__xss=3>나쁜 첫 글') && t.includes('로봇 질문'), 'flagged message content + feature shown as text');
ok((await pg.evaluate(() => window.__xss)) === undefined, 'no XSS from flagged content');
ok((await pg.textContent('#flagRows tr:nth-child(2) .flag-text')) === '(내용 없음)', 'flag without message');
await pg.click('#flagRows button');
await pg.waitForTimeout(200);
ok(last().action === 'review_flag' && last().flag_id === 7, 'review_flag');

// settings
await pg.click('#tab-settings');
await pg.waitForFunction(() => document.getElementById('sHaiku').value !== '');
ok((await pg.inputValue('#sHaiku')) === 'claude-haiku-5-5' && (await pg.inputValue('#sCode')) === '15', 'settings read');
await pg.fill('#sStart', '23'); await pg.fill('#sEnd', '7');
await pg.click('#settingsSave');
ok((await pg.textContent('#settingsErr')).includes('시작이 끝보다'), 'client validation text');
await pg.fill('#sStart', '8'); await pg.fill('#sEnd', '22'); await pg.fill('#sBudget', '50');
await pg.click('#settingsSave'); await pg.waitForTimeout(200);
ok(last().action === 'update_settings' && last().patch.monthly_budget_usd === 50 && last().patch.hours.start === 8 && last().patch.models.haiku === 'claude-haiku-5-5', 'update_settings patch');
ok(await pg.isHidden('#settingsErr'), 'no error after save');
mode.badSettings = true;
await pg.click('#settingsSave'); await pg.waitForSelector('#settingsErr:not([hidden])');
ok((await pg.textContent('#settingsErr')) === '요청 내용이 올바르지 않아요.', 'server error text shown');
await pg.fill('#classList input', '2027-06-30');
await pg.click('#classList button'); await pg.waitForTimeout(200);
ok(last().action === 'set_class_end' && last().class_id === 'c1' && last().project_end_date === '2027-06-30', 'set_class_end');
ok((await pg.textContent('#purgeBtn')) === '보관 기간 지난 그림·제출 파일 정리', 'purge button wording');
await pg.click('#purgeBtn');
await pg.waitForFunction(() => document.getElementById('purgeOut').textContent.startsWith('끝났어요'));
ok(sent.filter((s) => s.body.action === 'purge_storage').length === 3, 'purge repeated while full batches');
ok((await pg.textContent('#purgeOut')).includes('44명'), 'purge totals (' + (await pg.textContent('#purgeOut')) + ')');

// ---- one-student add card
mode.track = true;
await pg.click('#tab-students');
const count = (a) => sent.filter((s) => s.body.action === a).length;
const kstToday = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
await pg.screenshot({ path: '/tmp/add-card.png' });
await pg.click('#addSubmit');
ok((await pg.textContent('#addNickErr')).includes('별명을 적어 주세요') && count('create_students') === 1, 'empty nickname: message beside field, no request (only the earlier bulk call)');
await pg.fill('#addNick', '시험'); await pg.fill('#addClass', '시험반');
await pg.click('#addGrades >> text=중2');
ok((await pg.getAttribute('#addGrades >> text=중2', 'aria-pressed')) === 'true' && (await pg.$$('#addGrades [aria-pressed=true]')).length === 1, 'one grade pressed');
await pg.fill('#addCode', 'rm27-03');
ok((await pg.inputValue('#addCode')) === 'RM27-03', 'code uppercased as typed');
await pg.dblclick('#addSubmit');
await pg.waitForSelector('#addResult:not([hidden])');
await pg.waitForTimeout(300);
const cs = sent.filter((s) => s.body.action === 'create_students').at(-1).body;
ok(count('create_students') === 2 && JSON.stringify(cs) === JSON.stringify({ action: 'create_students', rows: [{ code: 'RM27-03', nickname: '시험', class_name: '시험반', grade_group: 'middle' }] }), 'double click sends one create_students with the right body');
const sc = sent.filter((s) => s.body.action === 'set_consent').at(-1).body;
ok(sc.consent_on === kstToday && sc.student_id === 'new-RM27-03', 'set_consent with today (KST) for the new id');
t = await pg.textContent('#addResult');
ok(t.includes('RM27-03') && t.includes('001234') && t.includes('PIN은 지금 한 번만 보여요'), 'result shows code and PIN once');
ok((await pg.textContent('#addResNick')) === '시험', 'result card shows nickname');
await pg.screenshot({ path: '/tmp/add-result.png' });
await pg.click('#addCopy');
ok((await pg.evaluate(() => navigator.clipboard.readText())) === 'RM27-03\t001234', 'copy code TAB PIN');
await pg.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
await pg.click('#addPrint');
ok((await pg.evaluate(() => window.__printed)) === 1, 'print button calls window.print');
ok(await pg.evaluate(() => document.body.classList.contains('print-card')), 'print button sets body.print-card');
await pg.emulateMedia({ media: 'print' });
ok(await pg.isVisible('#printCard') && await pg.isHidden('#studentTable'), 'print: card visible, student table hidden');
t = await pg.textContent('#printCard');
ok(t.includes('RM27-03') && t.includes('001234') && t.includes('https://ai.robomakers.co.kr') && t.includes('시험') && t.includes('PIN은 다른 사람에게 알려 주지 마세요'), 'print card content');
await pg.screenshot({ path: '/tmp/add-print.png' });
await pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
ok(await pg.evaluate(() => !document.body.classList.contains('print-card')), 'afterprint removes body.print-card');
ok(await pg.isHidden('#printCard') && await pg.isVisible('#studentTable'), 'print without class: table still shown, card hidden');
await pg.evaluate(() => { window.__printed = 0; });
await pg.click('#addPrint');
await pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await pg.click('#addPrint');
await pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
ok(await pg.evaluate(() => !document.body.classList.contains('print-card')), 'repeated print clicks: single afterprint clears class');
await pg.emulateMedia({ media: 'screen' });
ok(await pg.isHidden('#printCard'), 'print card hidden on screen');
await pg.evaluate(() => { document.getElementById('addConsent').checked = false; });
await pg.click('#addNext');
ok((await pg.inputValue('#addCode')) === 'RM27-04' && (await pg.inputValue('#addClass')) === '시험반' && (await pg.getAttribute('#addGrades >> text=중2', 'aria-pressed')) === 'true', 'next student: next code, class and grade kept');
ok((await pg.inputValue('#addNick')) === '' && (await pg.evaluate(() => document.activeElement.id)) === 'addNick', 'nickname empty and focused');
ok(((await pg.textContent('#printCard')) || '').trim() === '', 'print card PIN cleared');
ok(await pg.isChecked('#addConsent'), 'next student: consent checkbox reset to checked');
ok((await pg.evaluate(() => ['addResPin','addResCode','addResNick'].map((i) => document.getElementById(i).textContent).join(''))) === '', 'next student: PIN/code/nick cleared from hidden DOM');
// duplicate code
mode.createError = 'exists';
const sc0 = count('set_consent');
await pg.fill('#addNick', '중복');
await pg.click('#addSubmit');
await pg.waitForFunction(() => document.getElementById('addCodeErr').textContent !== '');
ok((await pg.textContent('#addCodeErr')) === '이미 있는 코드예요' && count('set_consent') === sc0 && (await pg.inputValue('#addNick')) === '중복' && await pg.isHidden('#addResult'), 'exists: message beside code, no consent call, input kept');
mode.createError = null;
// consent save fails
mode.consent500 = true;
await pg.click('#addSubmit');
await pg.waitForSelector('#addResult:not([hidden])');
await pg.waitForFunction(() => document.getElementById('addNote').textContent.includes('동의일을 저장하지 못했어요'));
ok((await pg.textContent('#addNote')) === '동의일을 저장하지 못했어요. 학생 표의 동의일 버튼으로 다시 저장해 주세요', 'consent failure note exact text');
ok((await pg.textContent('#addResult')).includes('001234'), 'consent failure: PIN still shown, notice shown');
mode.consent500 = false;
// consent unchecked
await pg.click('#addNext');
await pg.fill('#addNick', '무동의');
await pg.uncheck('#addConsent');
const sc1 = count('set_consent');
await pg.click('#addSubmit');
await pg.waitForSelector('#addResult:not([hidden])');
await pg.waitForTimeout(300);
ok(count('set_consent') === sc1, 'consent unchecked: no set_consent');
// race: next-student clicked while set_consent is in flight and failing
mode.consent500 = true; mode.consentDelay = 400;
await pg.click('#addNext');
await pg.check('#addConsent');
await pg.fill('#addNick', '경주');
await pg.click('#addSubmit');
await pg.waitForSelector('#addResult:not([hidden])');
await pg.click('#addNext');
await pg.uncheck('#addConsent');
await pg.waitForSelector('#status.err');
ok((await pg.textContent('#status')).includes('동의일을 저장하지 못했어요') && (await pg.textContent('#status')).includes('RM27'), 'race: consent failure reported via status after next-student');
mode.consent500 = false; mode.consentDelay = 0;
await pg.evaluate(() => { const e = document.getElementById('status'); e.classList.remove('err'); e.hidden = true; });
mode.track = false;

// ---------- 제출물 tab
await pg.route('**/__dl/**', (r) => r.fulfill({ status: 200, headers: { 'content-disposition': 'attachment; filename="x"' }, contentType: 'application/octet-stream', body: 'x' }));
const tabIdx = await pg.$$eval('.tab', (e) => e.map((x) => x.dataset.tab));
ok(tabIdx.join() === 'students,chats,cost,flags,submissions,settings', 'submissions tab sits after flags, before settings (' + tabIdx + ')');
await pg.click('#tab-submissions');
await pg.waitForSelector('#subRows tr td:nth-child(3)');
ok((await pg.$$('#subRows tr')).length === 2, 'submissions: two rows');
let r1 = (await pg.textContent('#subRows tr:first-child')).replace(/\s+/g, ' ');
ok(r1.includes('RM27-02') && r1.includes('토끼') && r1.includes('발명 설명서(최종).hwp') && r1.includes('<b>메모</b> 둘') && r1.includes('1.2MB') && r1.includes('12월 11일'), 'row 1 fields as text (' + r1 + ')');
ok((await pg.textContent('#subRows tr:nth-child(2)')).includes('<img src=x'), 'file name shown as text');
ok((await pg.evaluate(() => window.__xss)) === undefined, 'no XSS from file name / memo');
// filters
await pg.selectOption('#subClass', 'c1');
ok((await pg.$$eval('#subStudent option', (e) => e.map((x) => x.textContent))).join('|').includes('RM27-02 · 토끼'), 'student select labelled CODE · 별명');
await pg.selectOption('#subStudent', 's1');
ok((await pg.$$('#subRows tr')).length === 1 && (await pg.textContent('#subRows')).includes('.png'), 'student filter');
await pg.selectOption('#subStudent', '');
await pg.selectOption('#subClass', '');
ok((await pg.$$('#subRows tr')).length === 2, 'filters reset to all');
// download
const dl = pg.waitForEvent('download');
await pg.click('#subRows tr:first-child button[data-act=get]');
await dl;
const st1 = await pg.evaluate(() => window.__t.storage);
ok(JSON.stringify(st1.at(-1)) === JSON.stringify(['sign', 'submissions', 's2/u2.pdf', 60, { download: '발명 설명서(최종).hwp' }]), 'download: createSignedUrl(path,60,{download:name})');
// delete: confirm, cancel, then yes
await pg.click('#subRows tr:first-child button[data-act=del]');
ok((await pg.$$('#subRows button[data-act=yes]')).length === 1, 'delete asks in-page confirmation');
await pg.click('#subRows button[data-act=no]');
ok((await pg.$$('#subRows button[data-act=yes]')).length === 0 && (await pg.$$('#subRows tr')).length === 2, 'cancel keeps row');
await pg.click('#subRows tr:first-child button[data-act=del]');
await pg.click('#subRows button[data-act=yes]');
await pg.waitForFunction(() => document.querySelectorAll('#subRows tr').length === 1);
const st2 = await pg.evaluate(() => ({ s: window.__t.storage.at(-1), c: window.__t.calls.filter((x) => x[0] === 'delete') }));
ok(JSON.stringify(st2.s) === JSON.stringify(['remove', 'submissions', ['s2/u2.pdf']]) && JSON.stringify(st2.c.at(-1)) === JSON.stringify(['delete', 'submissions', 'f2']), 'delete: storage remove then table delete by id');
await pg.screenshot({ path: '/tmp/submit-admin.png' });
await pg.click('#subRows tr:first-child button[data-act=del]');
await pg.evaluate(() => { window.__data.submissions = []; });
await pg.click('#subRows button[data-act=yes]');
await pg.waitForFunction(() => document.getElementById('subRows').textContent.includes('아직 제출한 파일이 없어요.'));
ok(true, 'empty state text');
await pg.click('#tab-students');

// 403
mode.forbidden = true;
await pg.click('#tab-students');
await pg.click('#studentRows tr:first-child button:text-is("정지")');
await pg.waitForSelector('#status.err');
ok((await pg.textContent('#status')) === '강사 계정으로 로그인해 주세요', '403 message');
await pg.route(`${B}/`, (r) => r.fulfill({ contentType: 'text/html', body: '<title>login</title>' }));
await pg.click('#logoutBtn');
await pg.waitForURL(`${B}/`);
ok(true, '나가기 signs out and goes to login');
ok(errs.length === 0, 'no console / CSP errors ' + errs.join(' | '));
await b.close(); server.close();
