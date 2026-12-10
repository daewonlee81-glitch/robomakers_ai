const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/npm-tools/node_modules/playwright/index.mjs');
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Run: node web/tests/smoke/login_smoke.mjs  (needs playwright + google-chrome; see README.md)
// Shared academy PC (R14): an existing session is never entered automatically.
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
const STUB = fs.readFileSync(path.join(HERE, 'login_stub_app.js'), 'utf8');
const B = `http://127.0.0.1:${server.address().port}`;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ctx = await b.newContext({ viewport: { width: 420, height: 860 } });
const pg = await ctx.newPage();
const errs = [];
pg.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/.test(m.text())) errs.push(m.text()); });
pg.on('pageerror', (e) => errs.push('pageerror ' + e.message));
await pg.route('**/fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
await pg.route(`${B}/app.js`, (r) => r.fulfill({ contentType: 'text/javascript', body: STUB }));
await pg.route(`${B}/`, async (r) => { const res = await r.fetch(); r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } }); });
await pg.route(`${B}/invent/`, (r) => r.fulfill({ contentType: 'text/html', body: '<title>invent</title>' }));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const visible = (id) => pg.isVisible(`#${id}`);
const seed = (o) => pg.evaluate((o) => { localStorage.clear(); for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v); }, o);

// 0. the login screen introduces the Claude models the helper uses (static text)
await pg.goto(`${B}/`);
await pg.waitForSelector('#login-card:not(.hidden)');
{
  const t = (await pg.isVisible('#ai-card')) ? await pg.textContent('#ai-card') : '';
  ok(t.includes('Anthropic') && t.includes('Claude'), 'AI intro names Anthropic Claude');
  ok(/발명 노트 피드백\s*Claude Sonnet 5\.5/.test(t), 'AI intro: invent → Claude Sonnet 5.5');
  ok(/로봇 코드 도움\s*Claude Sonnet 5\.5/.test(t), 'AI intro: robot code → Claude Sonnet 5.5');
  ok(/로봇 아이디어·질문\s*Claude Haiku 5\.5/.test(t), 'AI intro: robot chat → Claude Haiku 5.5');
}

// 1. an elementary student left without pressing 나가기
await seed({
  'stub-me': JSON.stringify({ id: 's1', code: 'RM27-01', nickname: '토끼', grade_group: 'elem', role: 'student', active: true }),
  'rm-last-active': String(Date.now() - 5 * 60 * 1000),
  'rm-invent-private-inv1': '{"name":"김하늘","school":"로보초등학교"}',
  'rm-rules-ok-s1': '1',
});
await pg.reload();
await pg.waitForSelector('#resume-card:not(.hidden)');
await pg.waitForTimeout(400);
ok(pg.url() === `${B}/`, 'existing session is not entered automatically');
ok(!(await visible('login-card')) && !(await visible('menu-card')), 'only the resume choice is shown');
ok((await pg.textContent('#resume-btn')) === '토끼로 이어서 하기', 'resume label uses the nickname (' + (await pg.textContent('#resume-btn')) + ')');
ok((await pg.textContent('#switch-btn')) === '다른 학생으로 로그인', 'switch button');

// 2. 다른 학생으로 로그인 → signs out first, clears name/school, keeps rules-ok
await pg.click('#switch-btn');
await pg.waitForSelector('#login-card:not(.hidden)');
ok((await pg.evaluate(() => window.__t.logouts)) === 1, 'switch signs out');
const keys = await pg.evaluate(() => Object.keys(localStorage).sort());
ok(!keys.includes('rm-invent-private-inv1') && !keys.includes('rm-last-active') && keys.includes('rm-rules-ok-s1') && !keys.includes('stub-me'), 'private name/school removed, rules-ok kept (' + keys + ')');

// 3. PIN field: 6–20 digits
ok((await pg.textContent('label[for=pin]')) === '비밀번호 (6자리 이상 숫자)', 'PIN label wording');
await pg.fill('#code', 'rm27-09');
await pg.fill('#pin', '12345');
ok(!(await pg.$eval('#pin', (e) => e.checkValidity())), '5 digits rejected');
await pg.fill('#pin', '12345a');
ok(!(await pg.$eval('#pin', (e) => e.checkValidity())), 'letters rejected');
await pg.fill('#pin', '');
await pg.locator('#pin').pressSequentially('1'.repeat(25));
ok((await pg.inputValue('#pin')).length === 20, 'at most 20 digits typed');
ok(await pg.$eval('#pin', (e) => e.checkValidity()), '20 digits valid');
await pg.fill('#pin', '123456');
ok(await pg.$eval('#pin', (e) => e.checkValidity()), '6 digits valid');
await pg.fill('#pin', '12345678');
ok(await pg.$eval('#pin', (e) => e.checkValidity()), '8-digit teacher-style password valid');
ok((await pg.$eval('#pin', (e) => e.inputMode)) === 'numeric', 'numeric keypad');
await pg.click('#login-btn');
await pg.waitForSelector('#rules-card:not(.hidden)');
ok(JSON.stringify(await pg.evaluate(() => window.__t.logins)) === '[["rm27-09","12345678"]]', 'login sent with the 8-digit password');
ok((await pg.evaluate(() => window.__t.idle)) === 1, 'idle logout armed after login');
await pg.click('#rules-ok');
await pg.waitForSelector('#menu-card:not(.hidden)');
ok(true, 'fresh login goes straight on (rules → menu)');

// 4. reload with a recent session → choice again, 이어서 하기 → menu
await pg.reload();
await pg.waitForSelector('#resume-card:not(.hidden)');
ok((await pg.textContent('#resume-btn')) === '민준으로 이어서 하기', 'resume label with 으로');
await pg.click('#resume-btn');
await pg.waitForSelector('#menu-card:not(.hidden)');
ok((await pg.evaluate(() => window.__t.idle)) === 1, 'continue arms idle logout');

// 5. more than 60 minutes since the last input → signed out, plain login form
await pg.evaluate(() => localStorage.setItem('rm-last-active', String(Date.now() - 61 * 60 * 1000)));
await pg.reload();
await pg.waitForFunction(() => window.__t.logouts === 1);
await pg.waitForTimeout(300);
ok(await visible('login-card') && !(await visible('resume-card')), 'stale session signed out, login form shown');
ok((await pg.evaluate(() => localStorage.getItem('stub-me'))) === null, 'session gone');

// 6. elementary student continues → /invent/
await seed({ 'stub-me': JSON.stringify({ id: 's1', code: 'RM27-01', nickname: '', grade_group: 'elem', role: 'student', active: true }), 'rm-last-active': String(Date.now()), 'rm-rules-ok-s1': '1' });
await pg.reload();
await pg.waitForSelector('#resume-card:not(.hidden)');
ok((await pg.textContent('#resume-btn')) === 'RM27-01(으)로 이어서 하기', 'no nickname → code');
await pg.click('#resume-btn');
await pg.waitForURL(`${B}/invent/`);
ok(true, 'continue routes an elementary student to /invent/');

ok(errs.length === 0, 'no console / CSP errors ' + errs.join(' | '));
await b.close(); server.close();
