import { login, logout, loadOwnStudent, startIdleLogout } from './app.js';
import { continueLabel, isIdle, lastActive } from './session.js';

const $ = (id) => document.getElementById(id);
const INACTIVE = '지금은 사용할 수 없어요. 강사님께 물어보세요.';
const CARDS = ['login-card', 'resume-card', 'rules-card', 'menu-card'];

function show(which) {
  for (const id of CARDS) $(id).classList.toggle('hidden', id !== which);
}

function route(s) {
  if (s.grade_group === 'elem') return void (location.href = '/invent/');
  show('menu-card');
}

function afterLogin(s) {
  if (startIdleLogout()) return; // 60분 넘게 비어 있었음: 나가는 중
  if (s.role === 'teacher') return void (location.href = '/admin/');
  const key = `rm-rules-ok-${s.id}`;
  if (localStorage.getItem(key)) return route(s);
  show('rules-card');
  $('rules-ok').onclick = () => {
    localStorage.setItem(key, '1');
    route(s);
  };
}

// 학원 컴퓨터를 같이 쓰므로, 남아 있는 로그인으로 바로 들어가지 않고 누구인지 고르게 함.
function offerResume(s) {
  $('resume-btn').textContent = continueLabel(s.nickname, s.code);
  $('resume-btn').onclick = () => afterLogin(s);
  $('switch-btn').onclick = async () => {
    $('switch-btn').disabled = true;
    try { await logout(); } catch { /* 끊겼어도 로그인 화면으로 */ }
    $('switch-btn').disabled = false;
    $('login-error').textContent = '';
    show('login-card');
    $('code').focus();
  };
  show('resume-card');
}

// resume: 페이지를 열었을 때 이미 있던 로그인 (true) / 방금 로그인함 (false)
async function enter(resume) {
  const s = await loadOwnStudent();
  if (!s) {
    await logout();
    return false;
  }
  if (!s.active) {
    await logout();
    show('login-card');
    $('login-error').textContent = INACTIVE;
    return true;
  }
  if (resume) offerResume(s);
  else afterLogin(s);
  return true;
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('login-error');
  const btn = $('login-btn');
  err.textContent = '';
  btn.disabled = true;
  try {
    await login($('code').value, $('pin').value);
    if (!(await enter(false))) err.textContent = '학생 코드나 비밀번호가 맞지 않아요';
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
});

// 이미 로그인되어 있으면 "○○로 이어서 하기 / 다른 학생으로 로그인". 60분 넘게 입력이 없었으면 그냥 나가기.
(async () => {
  if (isIdle(lastActive(localStorage), Date.now())) {
    await logout();
    return;
  }
  await enter(true);
})().catch(() => {});
