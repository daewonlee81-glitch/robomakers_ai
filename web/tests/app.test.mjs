import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSSE } from '../sse.js';

test('single complete event', () => {
  const r = parseSSE('data: {"type":"delta","text":"안녕"}\n\n', '');
  assert.deepEqual(r.events, [{ type: 'delta', text: '안녕' }]);
  assert.equal(r.carry, '');
});

test('event split across two chunks merges into one', () => {
  const a = parseSSE('data: {"type":"del', '');
  assert.deepEqual(a.events, []);
  const b = parseSSE('ta","text":"x"}\n\n', a.carry);
  assert.deepEqual(b.events, [{ type: 'delta', text: 'x' }]);
  assert.equal(b.carry, '');
});

test('split exactly at the blank-line boundary', () => {
  const a = parseSSE('data: {"type":"delta","text":"a"}\n', '');
  assert.deepEqual(a.events, []);
  const b = parseSSE('\ndata: {"type":"delta","text":"b"}\n\n', a.carry);
  assert.deepEqual(b.events.map((e) => e.text), ['a', 'b']);
});

test('comment lines and empty events are ignored', () => {
  const r = parseSSE(': keep-alive\n\n\n\n:hi\ndata: {"type":"done"}\n\n', '');
  assert.deepEqual(r.events, [{ type: 'done' }]);
});

test('multi-line data is joined', () => {
  const r = parseSSE('data: {"type":"delta",\ndata: "text":"z"}\n\n', '');
  assert.deepEqual(r.events, [{ type: 'delta', text: 'z' }]);
});

test('CRLF separators and non-data fields', () => {
  const r = parseSSE('event: x\r\ndata: {"type":"delta","text":"q"}\r\n\r\n', '');
  assert.deepEqual(r.events, [{ type: 'delta', text: 'q' }]);
});

test('invalid JSON event is skipped', () => {
  const r = parseSSE('data: not json\n\ndata: {"type":"done"}\n\n', '');
  assert.deepEqual(r.events, [{ type: 'done' }]);
});

test('incomplete trailing event stays in carry', () => {
  const r = parseSSE('data: {"type":"done"}\n\ndata: {"ty', '');
  assert.equal(r.events.length, 1);
  assert.equal(r.carry, 'data: {"ty');
});
