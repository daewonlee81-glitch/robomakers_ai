import { parseSSE } from './sse.js';

export const CUT_OFF = '답변이 끊겼어요. 다시 해 볼까요?';

const FALLBACK = {
  not_active: '지금은 사용할 수 없어요. 강사님께 물어보세요.',
  no_consent: '보호자 동의가 확인되면 쓸 수 있어요. 강사님께 물어보세요.',
  auth: '다시 로그인해 주세요.',
  server: '잠시 문제가 생겼어요. 다시 해 볼까요?',
};

export function errorFrom(status, json) {
  let code = typeof json?.error === 'string' ? json.error : '';
  const msg = typeof json?.message === 'string' ? json.message : '';
  if (status === 401) code = 'auth';
  if (!code) code = 'server';
  return { code, message: msg || FALLBACK[code] || FALLBACK.server };
}

// Pure of browser/CDN deps so node tests can drive it with a fake fetch.
export async function consumeChat(fetchImpl, url, headers, body, onDelta) {
  const network = { error: { code: 'network', message: CUT_OFF } };
  let res;
  try {
    res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    return network;
  }
  if (!res.ok) {
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON body */ }
    return { error: errorFrom(res.status, json) };
  }
  let reader;
  try { reader = res.body.getReader(); } catch { return network; }
  const dec = new TextDecoder();
  let carry = '';
  for (;;) {
    let chunk;
    try {
      chunk = await reader.read();
    } catch {
      return network;
    }
    if (chunk.done) break;
    const r = parseSSE(dec.decode(chunk.value, { stream: true }), carry);
    carry = r.carry;
    for (const ev of r.events) {
      if (ev.type === 'delta') onDelta(ev.text); // errors from onDelta propagate
      else if (ev.type === 'done') return { done: ev };
    }
  }
  return network;
}
