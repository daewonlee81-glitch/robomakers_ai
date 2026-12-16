const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/npm-tools/node_modules/playwright/index.mjs');
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Run: node web/tests/smoke/proto_smoke.mjs  (needs playwright + google-chrome; see README.md)
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer((q, r) => {
  let u = decodeURIComponent(q.url.split('?')[0]);
  if (u.endsWith('/')) u += 'index.html';
  const f = path.join(WEB, u);
  if (!f.startsWith(WEB) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  r.end(fs.readFileSync(f));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const CSP = fs.readFileSync(new URL('../../../netlify.toml', import.meta.url), 'utf8').match(/Content-Security-Policy = "([^"]+)"/)[1];
const STUB = fs.readFileSync(path.join(HERE, 'proto_stub_app.js'), 'utf8');
const B = `http://127.0.0.1:${server.address().port}`;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const EVIL = '<img src=x onerror=window.__pwn=1>';

async function open(ctx, me, { blockSave = false } = {}) {
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/.test(m.text())) errs.push(m.text()); });
  pg.on('pageerror', (e) => errs.push('pageerror ' + e.message));
  await pg.addInitScript(([m, bs]) => {
    window.__me = m;
    if (bs) Storage.prototype.setItem = function () { throw new Error('blocked'); };
  }, [me, blockSave]);
  await pg.route('**/fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await pg.route(`${B}/app.js`, (r) => r.fulfill({ contentType: 'text/javascript', body: STUB }));
  await pg.route(`${B}/proto/`, async (r) => { const res = await r.fetch(); r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } }); });
  await pg.goto(B + '/proto/');
  await pg.waitForSelector('#toc li');
  return { pg, errs };
}
const MID = { id: 'stu-m', role: 'student', active: true, grade_group: 'middle' };
const ELEM = { id: 'stu-e', role: 'student', active: true, grade_group: null };

// ---- middle school: AI buttons, saving, safe text
{
  const ctx = await b.newContext({ viewport: { width: 1000, height: 900 } });
  const { pg, errs } = await open(ctx, MID);
  const asks = await pg.$$eval('a.ask:not([hidden])', (a) => a.map((x) => x.getAttribute('href')));
  ok(asks.length === 2, 'two AI buttons for middle school');
  ok(decodeURIComponent(asks[0].split('q=')[1]) === '[시제품 가이드 · 1장 자료 찾기] ', 'AI button carries chapter prefix');
  ok(await pg.isVisible('#robotLink'), 'robot link shown');
  ok(!(await pg.isVisible('#scope [data-for=elem]')) && (await pg.isVisible('#scope [data-for=older]')), 'older safety note shown');
  const solder = await pg.$$eval('ul.checks[data-ch=solder] label', (l) => l.map((x) => x.textContent));
  ok(solder.some((t) => t.includes('보호자')) && !solder.some((t) => t.includes('강사님이 옆에')), 'solder checks for older');
  ok(await pg.textContent('#toc li:nth-child(1) .cnt') === '0/5', 'toc starts at 0/5');
  await pg.check('#c-git-readme');
  ok(await pg.textContent('#toc li:nth-child(1) .cnt') === '1/5', 'toc counts a check');
  await pg.fill('#cmp thead input[data-name="0"]', EVIL);
  await pg.fill('#cmp input[data-row=volt][data-i="0"]', '3.3~5V');
  await pg.fill('#why', '녹이 덜 슬어서');
  await pg.reload();
  await pg.waitForSelector('#toc li');
  ok(await pg.isChecked('#c-git-readme'), 'check kept after reload');
  ok(await pg.inputValue('#cmp thead input[data-name="0"]') === EVIL, 'html-looking name kept as text');
  ok(await pg.inputValue('#why') === '녹이 덜 슬어서', 'reason kept');
  ok(!(await pg.evaluate(() => window.__pwn)) && (await pg.$$('#cmp img')).length === 0, 'no injected element');
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await pg.click('#copyCmp');
  await pg.waitForFunction(() => document.getElementById('copied').textContent);
  ok((await pg.textContent('#copied')).startsWith('복사했어요'), 'copy message');
  ok((await pg.evaluate(() => navigator.clipboard.readText())).includes('동작 전압: 3.3~5V'), 'clipboard has table text');
  await pg.screenshot({ path: '/tmp/proto-middle.png', fullPage: true });
  ok(errs.length === 0, 'no console / CSP errors: ' + errs.join(' | '));
  await ctx.close();
}

// ---- elementary (unknown grade): no AI, teacher checks
{
  const ctx = await b.newContext({ viewport: { width: 420, height: 900 } });
  const { pg, errs } = await open(ctx, ELEM);
  ok((await pg.$$('a.ask:not([hidden])')).length === 0, 'no AI buttons for elementary');
  ok((await pg.$$('#ch-git .ask-teacher:not([hidden]), #ch-parts .ask-teacher:not([hidden])')).length === 2, 'ask the teacher shown');
  ok(!(await pg.isVisible('#robotLink')), 'robot link hidden');
  ok(await pg.isVisible('#scope [data-for=elem]'), 'elementary safety note shown');
  const solder = await pg.$$eval('ul.checks[data-ch=solder] label', (l) => l.map((x) => x.textContent));
  ok(solder[0].includes('강사님') && !solder.some((t) => t.includes('보호자')), 'teacher check first for elementary');
  ok((await pg.innerText('#ch-power tbody tr:nth-child(3) td:last-child')).trim() === '초등은 쓰지 않아요.', 'no lithium for elementary');
  await pg.screenshot({ path: '/tmp/proto-elem.png', fullPage: true });
  const w = await pg.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 420, 'no sideways scroll on a phone: ' + w);
  ok(errs.length === 0, 'no console / CSP errors: ' + errs.join(' | '));
  await ctx.close();
}

// ---- storage blocked: still usable
{
  const ctx = await b.newContext();
  const { pg, errs } = await open(ctx, MID, { blockSave: true });
  await pg.check('#c-git-date');
  ok(await pg.isChecked('#c-git-date'), 'check works without storage');
  ok(await pg.isVisible('#toast'), 'not-saved notice shown');
  ok(errs.length === 0, 'no errors: ' + errs.join(' | '));
  await ctx.close();
}

await b.close();
server.close();
