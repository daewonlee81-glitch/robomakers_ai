// Stub of /app.js for the login smoke: the "session" is a localStorage entry, logout uses the real clearOnLogout.
import { clearOnLogout } from '/session.js';
const T = window.__t = { logouts: 0, idle: 0, logins: [] };
export async function loadOwnStudent() { const v = localStorage.getItem('stub-me'); return v ? JSON.parse(v) : null; }
export async function login(code, pin) {
  T.logins.push([code, pin]);
  if (pin !== '12345678') throw new Error('학생 코드나 비밀번호가 맞지 않아요');
  localStorage.setItem('stub-me', JSON.stringify({ id: 's9', code: code.toUpperCase(), nickname: '민준', grade_group: 'middle', role: 'student', active: true }));
  localStorage.setItem('rm-last-active', String(Date.now()));
}
export async function logout() { T.logouts++; localStorage.removeItem('stub-me'); clearOnLogout(localStorage); }
export function startIdleLogout() { T.idle++; return false; }
