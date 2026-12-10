import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { parseSSE } from './sse.js';

export { parseSSE };

export const sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const EMAIL_DOMAIN = 'students.robomakers.co.kr';
const LOGIN_FAIL = '학생 코드나 비밀번호가 맞지 않아요';
const CUT_OFF = '답변이 끊겼어요. 다시 해 볼까요?';

export function normalizeCode(code) {
  return String(code ?? '').trim().toUpperCase();
}

export function codeToEmail(code) {
  return `${normalizeCode(code).toLowerCase()}@${EMAIL_DOMAIN}`;
}

export async function login(code, pin) {
  const { error } = await sb.auth.signInWithPassword({
    email: codeToEmail(code),
    password: String(pin ?? ''),
  });
  if (error) throw new Error(LOGIN_FAIL);
}

export async function logout() {
  await sb.auth.signOut();
}

export async function loadOwnStudent() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const { data, error } = await sb
    .from('students')
    .select('id, nickname, grade_group, role, active')
    .eq('id', session.user.id)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

export async function requireStudent() {
  const row = await loadOwnStudent();
  if (!row) {
    location.href = '/';
    return new Promise(() => {}); // page is navigating away
  }
  if (row.role === 'teacher' && !location.pathname.startsWith('/admin/')) {
    location.href = '/admin/';
    return new Promise(() => {});
  }
  return row;
}

export async function chatStream(body, onDelta) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return { error: { code: 'no_session', message: LOGIN_FAIL } };
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: SUPABASE_PUBLISHABLE_KEY,
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { error: { code: 'network', message: CUT_OFF } };
  }
  if (!res.ok) {
    try {
      const j = await res.json();
      return { error: { code: j.error ?? 'error', message: j.message ?? '' } };
    } catch {
      return { error: { code: 'error', message: '' } };
    }
  }
  try {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let carry = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const r = parseSSE(dec.decode(value, { stream: true }), carry);
      carry = r.carry;
      for (const ev of r.events) {
        if (ev.type === 'delta') onDelta(ev.text);
        else if (ev.type === 'done') return { done: ev };
      }
    }
  } catch {
    /* fall through to cut-off */
  }
  return { error: { code: 'network', message: CUT_OFF } };
}

export function aiBanner(el) {
  const bar = document.createElement('div');
  bar.className = 'ai-banner';
  bar.setAttribute('role', 'status');
  bar.textContent = 'AI 도우미와 대화 중입니다';
  (el ?? document.body).prepend(bar);
  return bar;
}
