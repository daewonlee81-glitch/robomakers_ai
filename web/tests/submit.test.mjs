import test from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_EXT, MAX_BYTES, MAX_FILES, BAD_NAME, extOf, checkFile, formatSize, formatDate, uuid4 } from '../submit/model.js';

const E_FMT = '이 파일 형식은 올릴 수 없어요';
const E_SIZE = '20MB보다 큰 파일은 올릴 수 없어요';
const E_COUNT = '파일은 20개까지 올릴 수 있어요. 필요 없는 파일을 지워 주세요';

test('constants', () => {
  assert.deepEqual(ALLOWED_EXT, ['hwp', 'hwpx', 'pdf', 'docx', 'pptx', 'jpg', 'jpeg', 'png', 'py', 'ino', 'llsp3', 'sb3']);
  assert.equal(MAX_BYTES, 20971520);
  assert.equal(MAX_FILES, 20);
});
test('extOf', () => {
  assert.equal(extOf('발명 설명서(최종).HWP'), 'hwp');
  assert.equal(extOf('noext'), '');
  assert.equal(extOf('a.tar.PY'), 'py');
});
test('checkFile', () => {
  assert.equal(checkFile({ name: 'a.exe', size: 1 }, 0), E_FMT);
  assert.equal(checkFile({ name: 'noext', size: 1 }, 0), E_FMT);
  assert.equal(checkFile({ name: 'a.pdf', size: 20971521 }, 0), E_SIZE);
  assert.equal(checkFile({ name: 'a.pdf', size: 20971520 }, 0), '');
  assert.equal(checkFile({ name: 'a.pdf', size: 1 }, 20), E_COUNT);
  assert.equal(checkFile({ name: 'a.pdf', size: 1 }, 19), '');
  assert.equal(checkFile({ name: '사진.JPEG', size: 1 }, 0), '');
  assert.equal(checkFile({ name: '발명 설명서(최종).hwp', size: 0 }, 0), '');
});
test('unsafe names', () => {
  for (const n of ['a/b.pdf', 'a\\b.pdf', 'a\u0000.pdf', 'a\n.pdf', 'a‮.pdf', 'a⁦b.pdf', 'a‏b.pdf', 'a\u007f.pdf', 'a\u0085.pdf', '.pdf'.padStart(201, 'x')]) {
    assert.equal(checkFile({ name: n, size: 1 }, 0), BAD_NAME, JSON.stringify(n));
  }
  assert.match(BAD_NAME, /파일 이름/);
});
test('formatSize', () => {
  assert.equal(formatSize(1258291), '1.2MB');
  assert.equal(formatSize(348160), '340KB');
  assert.equal(formatSize(0), '0KB');
  assert.equal(formatSize(20971520), '20.0MB');
});
test('formatDate KST', () => {
  const now = Date.parse('2026-12-11T00:00:00Z');
  assert.equal(formatDate('2026-12-10T15:30:00Z', now), '12월 11일');
  assert.equal(formatDate('2026-12-10T14:30:00Z', now), '12월 10일');
});
test('formatDate adds year when KST year differs from now', () => {
  const now = Date.parse('2026-12-11T00:00:00Z');
  assert.equal(formatDate('2026-12-10T15:30:00Z', now), '12월 11일');
  assert.equal(formatDate('2027-01-04T15:00:00Z', Date.parse('2026-12-20T00:00:00Z')), '2027년 1월 5일');
  assert.equal(formatDate('2025-12-31T14:59:00Z', now), '2025년 12월 31일');
  // KST boundary: 2026-12-31T15:00Z is already 2027-01-01 in KST
  assert.equal(formatDate('2026-12-31T15:00:00Z', Date.parse('2026-12-31T14:00:00Z')), '2027년 1월 1일');
  assert.equal(formatDate('2026-12-31T15:00:00Z', Date.parse('2026-12-31T15:00:00Z')), '1월 1일');
});
test('uuid4 fallback format', () => {
  const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.equal(uuid4({}, () => new Uint8Array(16).fill(255)), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.equal(uuid4({}, () => new Uint8Array(16)), '00000000-0000-4000-8000-000000000000');
  const c = { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = (i * 37 + 11) & 255; return a; } };
  assert.match(uuid4(c), V4);
  assert.match(uuid4({ getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) }), V4);
  assert.equal(uuid4({ randomUUID: () => 'x' }), 'x');
});
