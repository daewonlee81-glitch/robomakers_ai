import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { callMessage, streamMessage } from './anthropic.ts';

const enc = new TextEncoder();
const ev = (type: string, data: unknown) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...(data as object) })}\n\n`;

function withFetch(fn: typeof fetch, body: () => Promise<void>) {
  const orig = globalThis.fetch;
  globalThis.fetch = fn;
  Deno.env.set('ANTHROPIC_API_KEY', 'test-key');
  return body().finally(() => {
    globalThis.fetch = orig;
  });
}

const baseOpts = {
  model: 'claude-haiku-5-5',
  system: 'SYS',
  messages: [{ role: 'user' as const, content: 'hi' }],
  max_tokens: 100,
};

const fullStream = [
  ev('message_start', {
    message: {
      usage: {
        input_tokens: 12,
        output_tokens: 1,
        cache_creation_input_tokens: 5,
        cache_read_input_tokens: 7,
      },
    },
  }),
  ev('content_block_delta', { delta: { type: 'text_delta', text: '안' } }),
  ev('content_block_delta', { delta: { type: 'text_delta', text: '녕' } }),
  ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } }),
  ev('message_stop', {}),
];

Deno.test('streamMessage: text order, usage, request shape', async () => {
  let captured: { url: string; init: RequestInit } | null = null;
  const f = ((url: string, init: RequestInit) => {
    captured = { url, init };
    // split mid-event across chunks to exercise buffering
    const all = fullStream.join('');
    const mid = Math.floor(all.length / 2);
    const body = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(all.slice(0, mid)));
        c.enqueue(enc.encode(all.slice(mid)));
        c.close();
      },
    });
    return Promise.resolve(new Response(body, { status: 200 }));
  }) as unknown as typeof fetch;
  await withFetch(f, async () => {
    const got: string[] = [];
    const r = await streamMessage({ ...baseOpts, onText: (t: string) => got.push(t) });
    assertEquals(got, ['안', '녕']);
    assertEquals(r.text, '안녕');
    assertEquals(r.stopped, 'end');
    assertEquals(r.usage.input_tokens, 12);
    assertEquals(r.usage.output_tokens, 9);
    assertEquals(r.usage.cache_creation_input_tokens, 5);
    assertEquals(r.usage.cache_read_input_tokens, 7);
    const c = captured!;
    assertEquals(c.url, 'https://api.anthropic.com/v1/messages');
    const h = new Headers(c.init.headers);
    assertEquals(h.get('anthropic-version'), '2023-06-01');
    assertEquals(h.get('x-api-key'), 'test-key');
    const b = JSON.parse(c.init.body as string);
    assertEquals(b.stream, true);
    assertEquals(b.system[0].cache_control.type, 'ephemeral');
    assertEquals(b.system[0].text, 'SYS');
    assertEquals(b.max_tokens, 100);
  });
});

Deno.test('streamMessage: max_tokens stop reason', async () => {
  const s = [
    ev('message_start', { message: { usage: { input_tokens: 1, output_tokens: 1 } } }),
    ev('content_block_delta', { delta: { type: 'text_delta', text: 'a' } }),
    ev('message_delta', { delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 3 } }),
    ev('message_stop', {}),
  ].join('');
  const f = (() => Promise.resolve(new Response(s, { status: 200 }))) as unknown as typeof fetch;
  await withFetch(f, async () => {
    const r = await streamMessage({ ...baseOpts, onText: () => {} });
    assertEquals(r.stopped, 'max_tokens');
  });
});

Deno.test('streamMessage: abort mid-stream returns partial and usage', async () => {
  const ac = new AbortController();
  const f = ((_u: string, init: RequestInit) => {
    const sig = init.signal!;
    const body = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(fullStream[0] + fullStream[1]));
        sig.addEventListener('abort', () => {
          try {
            c.error(new DOMException('aborted', 'AbortError'));
          } catch { /* already closed */ }
        });
      },
    });
    return Promise.resolve(new Response(body, { status: 200 }));
  }) as unknown as typeof fetch;
  await withFetch(f, async () => {
    const r = await streamMessage({
      ...baseOpts,
      signal: ac.signal,
      onText: () => ac.abort(),
    });
    assertEquals(r.stopped, 'aborted');
    assertEquals(r.text, '안');
    assertEquals(r.usage.input_tokens, 12);
    assertEquals(r.usage.output_tokens, 1);
  });
});

Deno.test('streamMessage: mid-stream TypeError -> stopped error, partial kept', async () => {
  const f = (() => {
    const body = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(fullStream[0] + fullStream[1]));
      },
      pull(c) {
        c.error(new TypeError('connection reset'));
      },
    });
    return Promise.resolve(new Response(body, { status: 200 }));
  }) as unknown as typeof fetch;
  const ow = console.warn;
  console.warn = () => {};
  await withFetch(f, async () => {
    const r = await streamMessage({ ...baseOpts, onText: () => {} });
    assertEquals(r.stopped, 'error');
    assertEquals(r.text, '안');
    assertEquals(r.usage.input_tokens, 12);
  }).finally(() => {
    console.warn = ow;
  });
});

Deno.test('streamMessage: error event after deltas -> stopped error, partial kept', async () => {
  const s = fullStream[0] + fullStream[1] + fullStream[2] +
    ev('error', { error: { type: 'overloaded_error', message: 'busy' } });
  const f = (() => Promise.resolve(new Response(s, { status: 200 }))) as unknown as typeof fetch;
  const ow = console.warn;
  console.warn = () => {};
  await withFetch(f, async () => {
    const r = await streamMessage({ ...baseOpts, onText: () => {} });
    assertEquals(r.stopped, 'error');
    assertEquals(r.text, '안녕');
    assertEquals(r.usage.input_tokens, 12);
  }).finally(() => {
    console.warn = ow;
  });
});

Deno.test('streamMessage: clean close without message_stop -> aborted', async () => {
  const s = fullStream[0] + fullStream[1];
  const f = (() => Promise.resolve(new Response(s, { status: 200 }))) as unknown as typeof fetch;
  await withFetch(f, async () => {
    const r = await streamMessage({ ...baseOpts, onText: () => {} });
    assertEquals(r.stopped, 'aborted');
    assertEquals(r.text, '안');
  });
});

Deno.test('streamMessage: abort before response -> aborted, zero usage', async () => {
  const ac = new AbortController();
  ac.abort();
  const f = (() => Promise.reject(new DOMException('aborted', 'AbortError'))) as unknown as typeof fetch;
  await withFetch(f, async () => {
    const r = await streamMessage({ ...baseOpts, signal: ac.signal, onText: () => {} });
    assertEquals(r.stopped, 'aborted');
    assertEquals(r.text, '');
    assertEquals(r.usage.output_tokens, 0);
  });
});

Deno.test('streamMessage: HTTP error throws with status', async () => {
  const f = (() =>
    Promise.resolve(
      new Response('{"error":{"type":"overloaded_error"}}', { status: 529 }),
    )) as unknown as typeof fetch;
  await withFetch(f, async () => {
    const e = await assertRejects(() => streamMessage({ ...baseOpts, onText: () => {} }));
    assert((e as Error).message.includes('529'));
  });
});

Deno.test('streamMessage: error event right after start -> stopped error, usage kept', async () => {
  const s = ev('message_start', { message: { usage: { input_tokens: 1, output_tokens: 0 } } }) +
    ev('error', { error: { type: 'overloaded_error', message: 'busy' } });
  const f = (() => Promise.resolve(new Response(s, { status: 200 }))) as unknown as typeof fetch;
  const ow = console.warn;
  let msg = '';
  console.warn = (m: string) => {
    msg = m;
  };
  await withFetch(f, async () => {
    const r = await streamMessage({ ...baseOpts, onText: () => {} });
    assertEquals(r.stopped, 'error');
    assertEquals(r.usage.input_tokens, 1);
    assert(msg.includes('overloaded_error'));
  }).finally(() => {
    console.warn = ow;
  });
});

Deno.test('callMessage: plain response', async () => {
  let body: Record<string, unknown> = {};
  const f = ((_u: string, init: RequestInit) => {
    body = JSON.parse(init.body as string);
    return Promise.resolve(
      new Response(
        JSON.stringify({
          content: [{ type: 'text', text: '하나' }, { type: 'text', text: '둘' }],
          usage: { input_tokens: 4, output_tokens: 2, cache_read_input_tokens: 0 },
        }),
        { status: 200 },
      ),
    );
  }) as unknown as typeof fetch;
  await withFetch(f, async () => {
    const r = await callMessage(baseOpts);
    assertEquals(r.text, '하나둘');
    assertEquals(r.usage.input_tokens, 4);
    assertEquals(r.usage.output_tokens, 2);
    assertEquals(body.stream, undefined);
    assertEquals((body.system as { cache_control: { type: string } }[])[0].cache_control.type, 'ephemeral');
  });
});

Deno.test('callMessage: HTTP error throws', async () => {
  const f = (() => Promise.resolve(new Response('no', { status: 401 }))) as unknown as typeof fetch;
  await withFetch(f, async () => {
    const e = await assertRejects(() => callMessage(baseOpts));
    assert((e as Error).message.includes('401'));
  });
});
