import { login, logout, loadOwnStudent } from './app.js';

const $ = (id) => document.getElementById(id);
const INACTIVE = '지금은 사용할 수 없어요. 강사님께 물어보세요.';

function show(which) {
  for (const id of ['login-card', 'rules-card', 'menu-card']) {
    $(id).classList.toggle('hidden', id !== which);
  }
}

function route(s) {
  if (s.grade_group === 'elem') return void (location.href = '/invent/');
  show('menu-card');
}

function afterLogin(s) {
  if (s.role === 'teacher') return void (location.href = '/admin/');
  const key = `rm-rules-ok-${s.id}`;
  if (localStorage.getItem(key)) return route(s);
  show('rules-card');
  $('rules-ok').onclick = () => {
    localStorage.setItem(key, '1');
    route(s);
  };
}

async function enter() {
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
  afterLogin(s);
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
    if (!(await enter())) err.textContent = '학생 코드나 비밀번호가 맞지 않아요';
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
});

// Already signed in (e.g. returning to "/")? Skip the form.
enter().catch(() => {});
