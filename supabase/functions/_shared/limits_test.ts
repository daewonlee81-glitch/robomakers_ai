import { assertEquals } from 'jsr:@std/assert@1';
import { gate } from './limits.ts';
import { DEFAULT_SETTINGS } from './types.ts';

Deno.test('gate', () => {
  const s = DEFAULT_SETTINGS;
  const now = new Date('2027-02-01T05:00:00Z'); // 14:00 KST
  assertEquals(gate({ now, feature: 'robot_code', usedToday: 15, monthCost: 0, inputChars: 10, settings: s }), {
    ok: false,
    code: 'daily_limit',
    message: '오늘 코드 작업은 다 썼어요. 내일 다시 할 수 있어요.',
  });
  assertEquals(gate({ now, feature: 'invent', usedToday: 0, monthCost: 40, inputChars: 10, settings: s }), {
    ok: true,
    model: 'haiku',
  });
  assertEquals(gate({ now, feature: 'robot_code', usedToday: 0, monthCost: 40, inputChars: 10, settings: s }).ok, false);
  const tooLong = gate({ now, feature: 'robot_chat', usedToday: 0, monthCost: 0, inputChars: 12_001, settings: s });
  assertEquals(tooLong.ok === false && tooLong.code, 'too_long');
  assertEquals(
    (gate({ now: new Date('2027-02-01T14:30:00Z'), feature: 'invent', usedToday: 0, monthCost: 0, inputChars: 10, settings: s }) as { code: string }).code,
    'outside_hours',
  );
  assertEquals(
    (gate({ now, feature: 'robot_chat', usedToday: 5, monthCost: 0, inputChars: 10, settings: s, studentLimits: { robot_chat: 5 } }) as { code: string }).code,
    'daily_limit',
  );
});
Deno.test('gate default models and boundaries', () => {
  const s = DEFAULT_SETTINGS;
  const now = new Date('2027-02-01T05:00:00Z');
  const base = { now, usedToday: 0, monthCost: 0, inputChars: 12_000, settings: s };
  assertEquals(gate({ ...base, feature: 'invent' }), { ok: true, model: 'sonnet' });
  assertEquals(gate({ ...base, feature: 'robot_code' }), { ok: true, model: 'sonnet' });
  assertEquals(gate({ ...base, feature: 'robot_chat' }), { ok: true, model: 'haiku' });
  // just under budget keeps sonnet for invent
  assertEquals(gate({ ...base, feature: 'invent', monthCost: 39.99 }), { ok: true, model: 'sonnet' });
  // length is checked before hours
  const r = gate({ ...base, now: new Date('2027-02-01T14:30:00Z'), feature: 'invent', inputChars: 12_001 });
  assertEquals(r.ok === false && r.code, 'too_long');
  // student limit of 0 blocks; 15 used of default 15 blocks, 14 does not
  assertEquals(gate({ ...base, feature: 'invent', studentLimits: { invent: 0 } }).ok, false);
  assertEquals(gate({ ...base, feature: 'robot_code', usedToday: 15 }).ok, false);
  assertEquals(gate({ ...base, feature: 'robot_code', usedToday: 14 }).ok, true);
});
Deno.test('effectiveLimit: numeric override only', async () => {
  const { effectiveLimit } = await import('./limits.ts');
  const s = DEFAULT_SETTINGS;
  assertEquals(effectiveLimit('robot_code', s, { robot_code: 0 }), 0);
  assertEquals(effectiveLimit('robot_code', s, { robot_code: '0' } as unknown as { robot_code: number }), 15);
  assertEquals(effectiveLimit('invent', s, null), 30);
  const now = new Date('2027-02-01T05:00:00Z');
  const g = gate({ now, feature: 'robot_chat', usedToday: 5, monthCost: 0, inputChars: 1, settings: s,
    studentLimits: { robot_chat: 'x' } as unknown as { robot_chat: number } });
  assertEquals(g.ok, true);
});
