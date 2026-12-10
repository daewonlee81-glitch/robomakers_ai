import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { parseSSE } from './sse.js';
import { consumeChat } from './stream.js';
import { clearOnLogout, createIdleWatch, markActive } from './session.js';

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
  markActive(localStorage); // 새로 들어온 학생: 앞사람의 오래된 입력 시각으로 바로 나가지 않게
}

// 나가기: 세션을 끊고, 이 브라우저에 남은 발명 노트 이름·학교(rm-invent-private-*)도 지움.
export async function logout() {
  try {
    await sb.auth.signOut();
  } finally {
    clearOnLogout(localStorage);
  }
}

// 60분 동안 어떤 화면에서도 입력이 없으면 나가기 → 첫 화면. 페이지마다 한 번만 켬.
// true = 이미 60분이 지나 나가는 중.
let idleOn = false;
export function startIdleLogout() {
  if (idleOn) return false;
  idleOn = true;
  const watch = createIdleWatch({
    storage: localStorage,
    onIdle: async () => {
      try { await logout(); } catch { /* 이미 끊김 */ }
      location.href = '/';
    },
  });
  if (watch.check()) return true; // 마지막 입력이 이미 60분 전
  watch.touch(true);
  const touch = () => watch.touch();
  for (const ev of ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart', 'scroll']) {
    window.addEventListener(ev, touch, { capture: true, passive: true });
  }
  setInterval(() => watch.check(), 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') watch.check();
  });
  return false;
}

export async function loadOwnStudent() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const { data, error } = await sb
    .from('students')
    .select('id, code, nickname, grade_group, role, active, consent_on')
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
  if (startIdleLogout()) return new Promise(() => {}); // 자리 비움으로 나가는 중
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
