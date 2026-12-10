import { assertEquals } from 'jsr:@std/assert@1';
import { moderate } from './moderation.ts';

function stub(text: string) {
  const orig = globalThis.fetch;
  Deno.env.set('ANTHROPIC_API_KEY', 'k');
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          content: [{ type: 'text', text }],
          usage: { input_tokens: 3, output_tokens: 4 },
        }),
        { status: 200 },
      ),
    )) as unknown as typeof fetch;
  return () => {
    globalThis.fetch = orig;
  };
}

Deno.test('moderate: flagged', async () => {
  const restore = stub('{"flag":true,"reason":"폭력"}');
  try {
    const r = await moderate('나쁜 말', 'claude-haiku-5-5');
    assertEquals(r.flag, true);
    assertEquals(r.reason, '폭력');
    assertEquals(r.usage.output_tokens, 4);
  } finally {
    restore();
  }
});

Deno.test('moderate: JSON embedded in extra text', async () => {
  const restore = stub('결과: {"flag":false,"reason":"안전"} 끝');
  try {
    const r = await moderate('안녕', 'claude-haiku-5-5');
    assertEquals(r.flag, false);
    assertEquals(r.reason, '안전');
  } finally {
    restore();
  }
});

Deno.test('moderate: broken JSON -> parse_error, flag false', async () => {
  const restore = stub('{"flag":tru');
  const origWarn = console.warn;
  let warns = 0;
  console.warn = () => {
    warns++;
  };
  try {
    const r = await moderate('x', 'claude-haiku-5-5');
    assertEquals(r.flag, false);
    assertEquals(r.reason, 'parse_error');
    assertEquals(r.usage.input_tokens, 3);
    assertEquals(warns, 1);
  } finally {
    console.warn = origWarn;
    restore();
  }
});

Deno.test('moderate: reason containing braces', async () => {
  const restore = stub('{"flag":true,"reason":"a {b} c"}');
  try {
    const r = await moderate('x', 'claude-haiku-5-5');
    assertEquals(r.flag, true);
    assertEquals(r.reason, 'a {b} c');
  } finally {
    restore();
  }
});
