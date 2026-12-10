import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { parseSSE } from './sse.js';
import { consumeChat } from './stream.js';

export { parseSSE };

export const sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const EMAIL_DOMAIN = 'students.robomakers.co.kr';
const LOGIN_FAIL = '학생 코드나 비밀번호가 맞지 않아요';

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
  const away = (to) => {
    location.href = to;
    return new Promise(() => {}); // page is navigating away
  };
  if (!row) return away('/');
  if (row.active === false) {
    await logout();
    return away('/');
  }
  const inAdmin = location.pathname.startsWith('/admin/');
  if (row.role === 'teacher' && !inAdmin) return away('/admin/');
  if (row.role !== 'teacher' && inAdmin) return away('/');
  return row;
}

export async function chatStream(body, onDelta) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return { error: { code: 'auth', message: '다시 로그인해 주세요.' } };
  return consumeChat(
    (u, o) => fetch(u, o),
    `${SUPABASE_URL}/functions/v1/chat`,
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: SUPABASE_PUBLISHABLE_KEY,
    },
    body,
    onDelta,
  );
}

export function aiBanner(el) {
  const bar = document.createElement('div');
  bar.className = 'ai-banner';
  bar.setAttribute('role', 'status');
  bar.textContent = 'AI 도우미와 대화 중입니다';
  (el ?? document.body).prepend(bar);
  return bar;
}
