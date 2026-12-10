const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/npm-tools/node_modules/playwright/index.mjs');
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Run: node web/tests/smoke/submit_smoke.mjs  (needs playwright + google-chrome; see README.md)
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
const STUB = fs.readFileSync(path.join(HERE, 'submit_stub_app.js'), 'utf8');
const B = `http://127.0.0.1:${server.address().port}`;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const E_FMT = '이 파일 형식은 올릴 수 없어요';
const E_COUNT = '파일은 20개까지 올릴 수 있어요. 필요 없는 파일을 지워 주세요';
const E_CONSENT = '보호자 동의서를 받은 뒤에 올릴 수 있어요. 강사님께 말씀해 주세요';
const EVIL = '<img src=x onerror=window.__pwn=1>.pdf';
const ROWS = [
  { id: 'a', path: '11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.hwp', file_name: '발명 설명서(최종).hwp', ext: 'hwp', size_bytes: 348160, memo: '<b>첫 번째</b> 메모', created_at: '2026-12-10T15:30:00Z' },
  { id: 'e', path: '11111111-1111-4111-8111-111111111111/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.pdf', file_name: EVIL, ext: 'pdf', size_bytes: 1258291, memo: '', created_at: '2026-12-09T01:00:00Z' },
];

async function open(cfg, url = '/submit/') {
  const ctx = await b.newContext({ viewport: { width: 900, height: 900 }, acceptDownloads: true });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/.test(m.text())) errs.push(m.text()); });
  pg.on('pageerror', (e) => errs.push('pageerror ' + e.message));
  await pg.addInitScript((c) => { window.__cfg = c; if (c.noUUID) delete Crypto.prototype.randomUUID; }, cfg);
  await pg.route('**/fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await pg.route(`${B}/app.js`, (r) => r.fulfill({ contentType: 'text/javascript', body: STUB }));
  await pg.route(`${B}/__dl/file`, (r) => r.fulfill({ status: 200, headers: { 'content-disposition': 'attachment; filename="x.hwp"' }, body: 'x' }));
  await pg.route(`${B}/submit/`, async (r) => { const res = await r.fetch(); r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } }); });
  await pg.goto(B + url);
  await pg.waitForSelector('#list li, #empty:not([hidden]), #consent:not([hidden])');
  return { pg, errs, calls: () => pg.evaluate(() => window.__t.calls), t: () => pg.evaluate(() => window.__t) };
}
const file = (name, size = 10) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(size, 1) });
const names = (c) => c.filter((x) => x[0] !== 'from' && x[0] !== 'select').map((x) => x[0]);

// ---- list + safe text + upload
{
  const { pg, errs, calls, t } = await open({ rows: ROWS });
  ok((await pg.$$('#list li')).length === 2, 'two rows listed');
  ok((await pg.textContent('#list li:first-child .nm')) === '발명 설명서(최종).hwp', 'name shown as text');
  ok((await pg.textContent('#list li:first-child .memo')) === '<b>첫 번째</b> 메모', 'memo shown as literal text');
  ok((await pg.textContent('#list li:nth-child(2) .nm')) === EVIL, 'html-looking name shown as literal text');
  ok((await pg.$$('#list img, #list b')).length === 0 && !(await pg.evaluate(() => window.__pwn)), 'no injected elements / handlers');
  ok((await pg.textContent('#list li:first-child .meta')).includes('340KB') && (await pg.textContent('#list li:first-child .meta')).includes('12월 11일'), 'size and KST date shown');
  await pg.screenshot({ path: '/tmp/submit-list.png', fullPage: true });
  ok(await pg.isHidden('#consent'), 'no consent notice when consent given');
  ok((await pg.getAttribute('#back', 'href')) === '/invent/', 'elem back link -> /invent/');
  // bad type: zero requests
  const before = (await calls()).length;
  await pg.setInputFiles('#file', file('a.exe'));
  await pg.click('#uploadBtn');
  ok((await pg.textContent('#err')) === E_FMT, 'exe -> format message');
  ok((await calls()).length === before, 'exe -> zero requests');
  // unsafe name
  await pg.setInputFiles('#file', file('a‮.pdf'));
  await pg.click('#uploadBtn');
  ok(/파일 이름/.test(await pg.textContent('#err')) && (await calls()).length === before, 'unsafe name rejected client-side, zero requests');
  // good upload
  await pg.setInputFiles('#file', file('사진 (1).JPEG', 50));
  await pg.fill('#memo', '내 사진');
  await pg.click('#uploadBtn');
  await pg.waitForFunction(() => document.querySelectorAll('#list li').length === 3);
  const c = await calls();
  const up = c.find((x) => x[0] === 'upload');
  const ins = c.find((x) => x[0] === 'insert');
  ok(names(c).join() === 'upload,insert', 'one upload then one insert: ' + names(c).join());
  ok(/^11111111-1111-4111-8111-111111111111\/[0-9a-f-]{36}\.jpeg$/.test(up[2]) && up[1] === 'submissions', 'path <uid>/<uuid>.jpeg');
  ok(up[5].upsert === false && up[5].contentType, 'upsert false + contentType');
  ok(Object.keys(ins[1]).sort().join() === 'ext,file_name,memo,path,size_bytes,student_id' && ins[1].ext === 'jpeg' && ins[1].file_name === '사진 (1).JPEG' && ins[1].memo === '내 사진' && ins[1].path === up[2] && ins[1].size_bytes === 50, 'insert has only allowed columns, original name kept');
  ok((await pg.textContent('#list li:first-child .nm')) === '사진 (1).JPEG', 'new row on top');
  ok((await pg.inputValue('#memo')) === '' && (await pg.textContent('#err')) === '', 'form reset after upload');
  // download
  const dl = pg.waitForEvent('download');
  await pg.click('#list li:nth-child(2) [data-act=get]');
  await dl;
  const sg = (await calls()).find((x) => x[0] === 'signed');
  ok(sg[2].endsWith('.hwp') && sg[3] === 60 && sg[4].download === '발명 설명서(최종).hwp', 'signed url (60s, download=original name)');
  // delete: cancel then confirm
  const n0 = (await calls()).length;
  await pg.click('#list li:nth-child(2) [data-act=del]');
  ok((await pg.textContent('#list li:nth-child(2)')).includes('정말 지울까요? 되살릴 수 없어요'), 'inline confirm shown');
  await pg.click('#list li:nth-child(2) [data-act=no]');
  ok((await calls()).length === n0 && (await pg.$$('#list li')).length === 3, 'cancel -> zero requests');
  await pg.click('#list li:nth-child(2) [data-act=del]');
  await pg.click('#list li:nth-child(2) [data-act=yes]');
  await pg.waitForFunction(() => document.querySelectorAll('#list li').length === 2);
  const c2 = (await calls()).slice(n0);
  ok(names(c2).join() === 'remove,delete', 'confirm -> storage remove then row delete: ' + names(c2).join());
  ok((await t()).rows.length === 2, 'row gone');
  ok(errs.length === 0, 'no console / CSP errors ' + errs.join(' | '));
}
// ---- too_many cleans up the object
{
  const { pg, errs, calls } = await open({ rows: ROWS, insertError: 'too_many' });
  await pg.setInputFiles('#file', file('a.pdf'));
  await pg.click('#uploadBtn');
  await pg.waitForFunction((m) => document.getElementById('err').textContent === m, E_COUNT);
  const c = await calls();
  const up = c.find((x) => x[0] === 'upload');
  const rm = c.filter((x) => x[0] === 'remove');
  ok(rm.length === 1 && rm[0][2].length === 1 && rm[0][2][0] === up[2], 'too_many -> removed the just-uploaded path once');
  ok(await pg.isEnabled('#uploadBtn'), 'button unlocked after failure');
  ok(errs.length === 0, 'no console errors (too_many) ' + errs.join(' | '));
}
// ---- cleanup failure is reported
{
  const { pg } = await open({ rows: ROWS, insertError: 'boom', removeError: true });
  await pg.setInputFiles('#file', file('a.pdf'));
  await pg.click('#uploadBtn');
  await pg.waitForFunction(() => document.getElementById('err').textContent.includes('정리하지 못한 파일'));
  const m = await pg.textContent('#err');
  ok(m === '올리지 못했어요. 잠시 뒤에 다시 해 주세요 (정리하지 못한 파일이 있어요. 강사님께 말씀해 주세요)', 'insert fails + remove error -> original + cleanup note: ' + m);
  ok(await pg.isEnabled('#uploadBtn'), 'button unlocked');
}
// ---- insert ok + list reload fails -> no remove, light message
{
  const { pg, calls } = await open({ rows: [], reloadError: true });
  await pg.setInputFiles('#file', file('a.pdf'));
  await pg.click('#uploadBtn');
  await pg.waitForFunction(() => document.getElementById('err').textContent.includes('올렸어요'));
  ok((await pg.textContent('#err')) === '올렸어요. 목록을 새로 고치지 못했어요', 'reload failure message');
  ok(!(await calls()).some((x) => x[0] === 'remove'), 'no remove call after successful insert');
  ok(await pg.isEnabled('#uploadBtn'), 'button unlocked');
}
// ---- no crypto.randomUUID -> fallback still uploads; no accept attribute
{
  const { pg, errs, calls } = await open({ rows: [], noUUID: true });
  ok(!(await pg.evaluate(() => typeof crypto.randomUUID === 'function')), 'randomUUID removed');
  ok((await pg.getAttribute('#file', 'accept')) === null, 'file input has no accept attribute');
  await pg.setInputFiles('#file', file('a.sb3'));
  await pg.click('#uploadBtn');
  await pg.waitForFunction(() => document.querySelectorAll('#list li').length === 1);
  const up = (await calls()).find((x) => x[0] === 'upload');
  ok(/^11111111-1111-4111-8111-111111111111\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.sb3$/.test(up[2]), 'fallback uuid path ' + up[2]);
  ok(await pg.isEnabled('#uploadBtn') && (await pg.textContent('#uploadBtn')) === '올리기', 'button unlocked');
  ok(errs.length === 0, 'no console errors (fallback) ' + errs.join(' | '));
}
// ---- double click -> one upload
{
  const { pg, calls } = await open({ rows: [], uploadSlow: 300 });
  ok(await pg.isVisible('#empty'), 'empty state text');
  await pg.setInputFiles('#file', file('a.pdf'));
  await pg.evaluate(() => { const b = document.getElementById('uploadBtn'); b.click(); b.click(); });
  ok((await pg.textContent('#uploadBtn')) === '올리는 중…' && await pg.isDisabled('#uploadBtn'), 'locked and labelled while uploading');
  await pg.waitForFunction(() => document.querySelectorAll('#list li').length === 1);
  ok((await calls()).filter((x) => x[0] === 'upload').length === 1, 'double click -> one upload');
}
// ---- no consent
{
  const { pg, errs, calls } = await open({ rows: [], consent: false, grade: 'high' });
  ok((await pg.textContent('#consent')) === E_CONSENT && await pg.isVisible('#consent'), 'consent message shown');
  ok(await pg.isDisabled('#uploadBtn') && await pg.isDisabled('#file'), 'upload locked');
  ok((await pg.getAttribute('#back', 'href')) === '/', 'non-elem back link -> /');
  await pg.screenshot({ path: '/tmp/submit-nocons.png', fullPage: true });
  ok(!(await calls()).some((x) => ['upload', 'insert'].includes(x[0])), 'no upload/insert');
  ok(errs.length === 0, 'no console errors (no consent) ' + errs.join(' | '));
}
// ---- header links in invent / robot
for (const p of ["/invent/", "/robot/"]) {
  const src = fs.readFileSync(path.join(WEB, p, 'index.html'), 'utf8');
  ok(/<a class="btn" href="\/submit\/">작품 제출<\/a>/.test(src.match(/<header class="top">[\s\S]*?<\/header>/)[0]), `${p} header has 작품 제출 link`);
}
await b.close(); server.close();
