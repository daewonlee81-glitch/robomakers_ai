import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['index.html', 'invent/index.html', 'robot/index.html', 'admin/index.html'];
const read = (p) => fs.readFileSync(path.join(WEB, p), 'utf8');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'tests' || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(css|html|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('old palette gone', () => {
  const banned = ['#2346d8', '#ffcf33', '#e8443a', '#11142a', '#1b2040', '--cobalt', '--sun', '--coral', 'light-dark('];
  for (const f of walk(WEB)) {
    const txt = fs.readFileSync(f, 'utf8').toLowerCase();
    for (const b of banned) assert.ok(!txt.includes(b), `${path.relative(WEB, f)} still has ${b}`);
  }
});

test('brand vars', () => {
  const css = read('styles.css');
  assert.ok(css.includes('--brand: #2E6ABF'));
  assert.ok(css.includes('color-scheme: light'));
});

test('logo on every page', () => {
  for (const p of PAGES) {
    const h = read(p);
    assert.match(h, /<img[^>]*src="\/assets\/logo\.png"[^>]*alt="로보메이커스"|<img[^>]*alt="로보메이커스"[^>]*src="\/assets\/logo\.png"/, p);
    assert.match(h, /<link[^>]*rel="icon"[^>]*href="\/assets\/favicon\.png"/, p);
  }
});

test('logo files', () => {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const f of ['assets/logo.png', 'assets/favicon.png']) {
    const b = fs.readFileSync(path.join(WEB, f));
    assert.ok(b.subarray(0, 8).equals(sig), f);
  }
});
