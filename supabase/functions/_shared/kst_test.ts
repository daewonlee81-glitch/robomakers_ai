import { assertEquals } from 'jsr:@std/assert@1';
import { inHours, kstDay, kstMonth } from './kst.ts';

Deno.test('kstDay crosses midnight', () => {
  assertEquals(kstDay(new Date('2027-01-31T15:30:00Z')), '2027-02-01');
  assertEquals(kstMonth(new Date('2027-02-28T15:00:00Z')), '2027-03');
});
Deno.test('inHours', () => {
  const h = { start: 7, end: 23 };
  assertEquals(inHours(new Date('2027-01-31T21:59:00Z'), h), false);
  assertEquals(inHours(new Date('2027-01-31T22:00:00Z'), h), true);
  assertEquals(inHours(new Date('2027-02-01T13:59:00Z'), h), true);
  assertEquals(inHours(new Date('2027-02-01T14:00:00Z'), h), false);
});
