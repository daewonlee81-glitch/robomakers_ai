import { assertEquals, assertNotEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { inventUserMessage, systemPrompt } from './prompts.ts';
import type { InventionData } from './invent_steps.ts';

Deno.test('invent system prompt forbids ghost-writing', () => {
  const p = systemPrompt('invent', 'elem');
  assertStringIncludes(p, '대신 써 주지 않');
  assertStringIncludes(p, '면담');
  assertStringIncludes(p, '초등학생');
});
Deno.test('grade groups differ', () => {
  assertNotEquals(systemPrompt('invent', 'elem'), systemPrompt('invent', 'high'));
});
Deno.test('system prompt is constant per (feature, grade)', () => {
  assertEquals(systemPrompt('invent', 'middle'), systemPrompt('invent', 'middle'));
});
Deno.test('robot prompt sends hazards to teacher', () => {
  assertStringIncludes(systemPrompt('robot_code', 'middle'), '강사님과 함께');
  assertStringIncludes(systemPrompt('robot_chat', 'elem'), '강사님과 함께');
});
Deno.test('invent user message', () => {
  const m = inventUserMessage('content', { title: '화분 받침', idea: '흙이 마르면 알림', content: '① 센서…' } as InventionData);
  assertStringIncludes(m, '구조와 원리');
  assertStringIncludes(m, '① 센서');
  assertStringIncludes(m, '과학 원리 이름');
  assertStringIncludes(m, '화분 받침');
});
Deno.test('empty text is marked', () => {
  const m = inventUserMessage('purpose', {} as InventionData);
  assertStringIncludes(m, '(아직 비어 있음)');
});
Deno.test('search step includes kw, prior rows and verdict', () => {
  const m = inventUserMessage('search', {
    kw: '화분 수분', verdict: '비슷한 것은 있다',
    prior: [{ no: '10-1', name: '자동 급수 화분', diff: '작다' }],
  } as InventionData);
  for (const s of ['화분 수분', '10-1', '자동 급수 화분', '작다', '비슷한 것은 있다']) assertStringIncludes(m, s);
});
Deno.test('sumDone includes all summary items', () => {
  const m = inventUserMessage('sumDone', { sMotive: 'AAA동기', idea: 'BBB아이디어', verdict: 'CCC결과' } as InventionData);
  for (const s of ['AAA동기', 'BBB아이디어', 'CCC결과']) assertStringIncludes(m, s);
});
Deno.test('done step checks all criteria and all explanation items', () => {
  const m = inventUserMessage('done', { motive: 'M1', refs: 'R1', effect: 'E1' } as InventionData);
  for (const c of ['창작 과정의 노력', '창의성과 탐구성', '작품 완성도', '실용성과 경제성']) assertStringIncludes(m, c);
  for (const s of ['M1', 'R1', 'E1']) assertStringIncludes(m, s);
});
Deno.test('user message never carries personal fields', () => {
  const d = { title: 't', name: '김하늘', school: '로보초', teacher: '박선생' } as unknown as InventionData;
  const m = inventUserMessage('info', d);
  for (const s of ['김하늘', '로보초', '박선생']) assertEquals(m.includes(s), false);
});
Deno.test('context title/idea are clipped; inventContextPart matches what is sent', async () => {
  const { inventContextPart, CONTEXT_MAX } = await import('./prompts.ts');
  const d = { title: 't'.repeat(500), idea: 'x'.repeat(30_000), motive: '동기' } as InventionData;
  const m = inventUserMessage('motive', d);
  assertEquals([...m].filter((c) => c === 'x').length, CONTEXT_MAX.idea);
  assertEquals([...m].filter((c) => c === 't').length, CONTEXT_MAX.title);
  assertStringIncludes(m, inventContextPart('motive', d));
  assertEquals(inventContextPart('info', d), '');
});
Deno.test('malformed prior does not throw', () => {
  const m = inventUserMessage('search', { prior: 'oops', kw: 'k' } as unknown as InventionData);
  assertStringIncludes(m, '(아직 비어 있음)');
  const m2 = inventUserMessage('search', { prior: [null, 3, { name: '자동 화분' }] } as unknown as InventionData);
  assertStringIncludes(m2, '자동 화분');
});
