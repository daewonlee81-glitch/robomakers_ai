import { assertEquals } from 'jsr:@std/assert@1';
import { maskPII } from './pii.ts';

Deno.test('maskPII', () => {
  assertEquals(maskPII('엄마 번호 010-1234-5678 이야').text, '엄마 번호 [가림] 이야');
  assertEquals(maskPII('a@b.com, 060101-3123456').text, '[가림], [가림]');
  assertEquals(maskPII('김포한강1로 250 골든타임빌딩').found, true);
  assertEquals(maskPII('모터를 90도 돌려요').found, false);
});
Deno.test('maskPII more phones and false positives', () => {
  assertEquals(maskPII('01012345678').text, '[가림]');
  assertEquals(maskPII('집 031-987-6543').text, '집 [가림]');
  assertEquals(maskPII('02-123-4567').text, '[가림]');
  assertEquals(maskPII('2번 포트에 연결').found, false);
  assertEquals(maskPII('모터로 90도 돌려요').found, false);
  assertEquals(maskPII('센서 값이 1234567 이에요').found, false);
  assertEquals(maskPII('김포한강1로 250 골든타임빌딩').text, '[가림] 골든타임빌딩');
  assertEquals(maskPII('깨끗한 글').found, false);
});
Deno.test('maskPII does not flag particles before numbers', () => {
  for (
    const sentence of [
      '로봇을 앞으로 50cm 이동',
      '왼쪽으로 90cm',
      '센서로 2 개 읽어요',
      '모터를 앞으로 5 초',
      '속도를 앞으로 100% 로',
      '모터로 90도 돌려요',
      '2번 포트',
      '마음대로 50 개',
      '규칙대로 90 도 돌려요',
      '지시대로 3 개 옮겨요',
      '설계대로 5 cm 움직여요',
    ]
  ) {
    assertEquals(maskPII(sentence), { text: sentence, found: false }, sentence);
  }
});
Deno.test('maskPII road addresses', () => {
  assertEquals(maskPII('한강로12번길 5').found, true);
});
