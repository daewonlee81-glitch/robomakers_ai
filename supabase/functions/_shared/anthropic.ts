import type { Usage } from './types.ts';

const ENDPOINT = 'https://api.anthropic.com/v1/messages';

export type Msg = { role: 'user' | 'assistant'; content: string };
export type CallOpts = {
  model: string;
  system: string;
  messages: Msg[];
  max_tokens: number;
  signal?: AbortSignal;
};
export type StreamOpts = CallOpts & { onText: (t: string) => void };

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError' ||
    (e instanceof Error && e.name === 'AbortError');
}

async function post(o: CallOpts, stream: boolean): Promise<Response> {
  const body: Record<string, unknown> = {
    model: o.model,
    max_tokens: o.max_tokens,
    system: [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }],
    messages: o.messages,
  };
  if (stream) body.stream = true;
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'x-api-key': Deno.env.get('ANTHROPIC_API_KEY') ?? '',
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: o.signal,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`anthropic_http_${res.status}: ${detail.slice(0, 300)}`);
  }
  return res;
}

function toUsage(u: Record<string, number> | undefined, prev?: Usage): Usage {
  const out: Usage = {
    input_tokens: u?.input_tokens ?? prev?.input_tokens ?? 0,
    output_tokens: u?.output_tokens ?? prev?.output_tokens ?? 0,
  };
  const cc = u?.cache_creation_input_tokens ?? prev?.cache_creation_input_tokens;
  const cr = u?.cache_read_input_tokens ?? prev?.cache_read_input_tokens;
  if (cc !== undefined) out.cache_creation_input_tokens = cc;
  if (cr !== undefined) out.cache_read_input_tokens = cr;
  return out;
}

export async function streamMessage(
  o: StreamOpts,
): Promise<
  { text: string; usage: Usage; stopped: 'end' | 'max_tokens' | 'aborted' | 'error' }
> {
  let text = '';
  let usage: Usage = { input_tokens: 0, output_tokens: 0 };
  let stopped: 'end' | 'max_tokens' | 'aborted' | 'error' = 'end';
  let sawStop = false;
  let res: Response;
  try {
    res = await post(o, true);
  } catch (e) {
    // Abort before headers arrive: nothing was received. HTTP/other errors still throw.
    if (isAbort(e) || o.signal?.aborted) return { text, usage, stopped: 'aborted' };
    throw e;
  }

  const handle = (raw: string) => {
    const dataLine = raw.split('\n').find((l) => l.startsWith('data:'));
    if (!dataLine) return;
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(dataLine.slice(5).trim());
    } catch {
      return;
    }
    switch (ev.type) {
      case 'message_start':
        usage = toUsage(ev.message?.usage);
        break;
      case 'content_block_delta':
        if (ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
          text += ev.delta.text;
          o.onText(ev.delta.text);
        }
        break;
      case 'message_delta':
        usage = toUsage(ev.usage, usage);
        if (ev.delta?.stop_reason === 'max_tokens') stopped = 'max_tokens';
        break;
      case 'message_stop':
        sawStop = true;
        break;
      case 'error':
        throw new Error(
          `anthropic_stream_error: ${ev.error?.type ?? 'unknown'}: ${ev.error?.message ?? ''}`,
        );
    }
  };

  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        handle(chunk);
      }
    }
    if (buf.trim()) handle(buf);
  } catch (e) {
    if (isAbort(e) || o.signal?.aborted) {
      return { text, usage, stopped: 'aborted' };
    }
    // Failure after the stream started: keep what was received so it can be billed/recorded.
    console.warn(`anthropic stream interrupted: ${(e as Error)?.message ?? e}`);
    return { text, usage, stopped: 'error' };
  }
  if (!sawStop) return { text, usage, stopped: 'aborted' };
  return { text, usage, stopped };
}

export async function callMessage(o: CallOpts): Promise<{ text: string; usage: Usage }> {
  const res = await post(o, false);
  const j = await res.json();
  const text = (j.content ?? [])
    .filter((b: { type: string }) => b.type === 'text')
    .map((b: { text: string }) => b.text)
    .join('');
  return { text, usage: toUsage(j.usage) };
}
