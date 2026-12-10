const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/npm-tools/node_modules/playwright/index.mjs');
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Run: node web/tests/smoke/invent_smoke.mjs  (needs playwright + google-chrome; see README.md)
// Important #5: the example notebook never becomes the student's work.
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
const CSP = fs.readFileSync(new URL('../../../netlify.toml', import.meta.url), 'utf8').match(/Content-Security-Policy = "([^"]+)"/)[1]; // real netlify CSP
const STUB = fs.readFileSync(path.join(HERE, 'invent_stub_app.js'), 'utf8');
const B = `http://127.0.0.1:${server.address().port}`;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
const pg = await ctx.newPage();
const errs = [];
pg.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/.test(m.text())) errs.push(m.text()); });
pg.on('pageerror', (e) => errs.push('pageerror ' + e.message));
await pg.route('**/fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
await pg.route(`${B}/app.js`, (r) => r.fulfill({ contentType: 'text/javascript', body: STUB }));
await pg.route(`${B}/invent/`, async (r) => { const res = await r.fetch(); r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } }); });
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const EXAMPLE = ['화분', '김하늘', '로보초등학교', '바질'];

await pg.goto(`${B}/invent/`);
await pg.waitForSelector('#step h2');
ok(await pg.isVisible('#sampleNote'), 'sample note shown for a new student');
ok((await pg.textContent('#paper')).includes('물 줄 때를 알려 주는 똑똑한 화분 받침'), 'preview shows the example');
ok((await pg.inputValue('#f-kw')) === '' && (await pg.textContent('.prior')).includes('아직 적은 것이 없어요'), 'inputs are blank while the example is shown (search step)');
await pg.click('#rail button[data-i="5"]'); // 동기
await pg.waitForSelector('#f-motive');
ok((await pg.inputValue('#f-motive')) === '', 'example paragraph is not in the textarea');
await pg.click('#rail button[data-i="0"]'); // 작품 정보
await pg.waitForSelector('#f-title');
ok((await pg.inputValue('#f-title')) === '' && (await pg.inputValue('#f-name')) === '' && (await pg.inputValue('#f-school')) === '', 'title / name / school blank');
await pg.waitForTimeout(600);
ok((await pg.evaluate(() => window.__t.rpcs.length)) === 0, 'browsing the example saves nothing');

await pg.locator('#f-title').pressSequentially('내 발명');
await pg.waitForFunction(() => window.__t.rpcs.length > 0);
await pg.waitForTimeout(700);
const rpcs = await pg.evaluate(() => window.__t.rpcs);
const last = rpcs.at(-1)[1];
ok(rpcs.every(([n]) => n === 'save_invention'), 'saved through save_invention');
ok(last.p_title === '내 발명', 'title is only what the student typed (' + last.p_title + ')');
const dataStr = JSON.stringify(rpcs.map((r) => r[1].p_data));
ok(!EXAMPLE.some((w) => dataStr.includes(w)), 'no example paragraph in any saved payload');
ok(last.p_data.at === 'info' && last.p_data.motive === '' && Array.isArray(last.p_data.prior) && last.p_data.prior.length === 0, 'blank notebook + the edit');
const ls = await pg.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));
ok(!EXAMPLE.some((w) => JSON.stringify(ls).includes(w)), 'example name / school never written to localStorage (' + JSON.stringify(ls) + ')');
ok(ls[`rm-invent-private-${last.p_id}`] === '{"name":"","school":""}', 'private key is for the new invention id');
ok(new Set(rpcs.map((r) => r[1].p_id)).size === 1, 'one invention id');
ok(await pg.isHidden('#sampleNote'), 'sample note gone after the first edit');
ok(!(await pg.textContent('#paper')).includes('화분'), 'preview now shows the student\'s own notebook');
ok((await pg.$$('#rail button.done')).length <= 1, 'rail no longer marks example steps as done');
await pg.locator('#f-name').pressSequentially('이');
await pg.waitForTimeout(300);
ok((await pg.evaluate((k) => localStorage.getItem(k), `rm-invent-private-${last.p_id}`)) === '{"name":"이","school":""}', 'own name kept locally');
ok(!JSON.stringify((await pg.evaluate(() => window.__t.rpcs)).map((r) => r[1].p_data)).includes('"name"'), 'name never sent');
// model label under the new AI feedback
await pg.click('#rail button[data-i="4"]'); // an AI step
await pg.waitForSelector('#aiBtn');
const lab = () => pg.evaluate(() => { const e = document.querySelector('#aiPanel .ai-model'); return e && !e.hidden ? e.textContent : ''; });
await pg.evaluate(() => { window.__chat = 'ok'; window.__model = 'claude-sonnet-5-5'; });
await pg.click('#aiBtn');
await pg.waitForFunction(() => document.getElementById('aiBtn').textContent === 'AI 피드백 받기' && document.getElementById('aiText').textContent);
ok((await lab()) === 'Claude Sonnet 5.5', 'new feedback shows model name (' + (await lab()) + ')');
await pg.evaluate(() => { window.__model = 'claude-haiku-5-5-20261001'; });
await pg.click('#aiBtn');
await pg.waitForFunction(() => document.querySelector('#aiPanel .ai-model')?.textContent === 'Claude Haiku 5.5', null, { timeout: 5000 }).catch(() => {});
ok((await lab()) === 'Claude Haiku 5.5', 'budget fallback to Haiku shows Claude Haiku 5.5 (' + (await lab()) + ')');
await pg.screenshot({ path: '/tmp/model-invent.png' });
await pg.click('#rail button[data-i="3"]'); await pg.click('#rail button[data-i="4"]'); // leave and return: stored feedback
await pg.waitForSelector('#aiPanel:not([hidden])');
ok((await pg.textContent('#aiLabel')) === '지난 피드백' && (await lab()) === '', '지난 피드백 has no model name');
await pg.evaluate(() => { window.__chat = 'cut'; });
await pg.click('#aiBtn');
await pg.waitForSelector('#aiErr:not([hidden])');
ok((await lab()) === '', 'stream ending in error shows no model name');
await pg.evaluate(() => { window.__chat = 'ok'; window.__model = ''; });
await pg.click('#aiBtn');
await pg.waitForFunction(() => document.getElementById('aiBtn').textContent === 'AI 피드백 받기' && !document.getElementById('aiErr').textContent);
ok((await lab()) === '', 'empty model shows nothing');
ok(errs.length === 0, 'no console / CSP errors ' + errs.join(' | '));
await b.close(); server.close();
