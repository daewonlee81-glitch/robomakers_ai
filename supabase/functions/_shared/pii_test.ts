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
