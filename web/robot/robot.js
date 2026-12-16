import { sb, requireStudent, chatStream, aiBanner, logout } from '../app.js';
import { modelLabel } from '../model_label.js';
import { createController, LIST_FAIL } from './state.js';
import { renderMessage, lengthState, remainingText, convTitle, sendKey, TOO_LONG, queryPrefill } from './render.js';

const $ = (id) => document.getElementById(id);
const MODES = { chat: 'robot_chat', code: 'robot_code' };
const LOAD_FAIL = '불러오지 못했어요. 인터넷 연결을 확인하고 다시 해 볼까요?';

let me = null;
let mode = 'chat';
let streaming = false;
let remaining;
let loadSeq = 0;
let convs = [];

function showNotice(t) {
  $('notice').textContent = t || '';
  $('notice').hidden = !t;
}

function scrollDown() {
  const log = $('log');
  log.scrollTop = log.scrollHeight;
}

function addBubble(role, text) {
  $('hello')?.remove();
  const d = document.createElement('div');
  d.className = `msg ${role === 'user' ? 'user' : 'ai'}`;
  if (role === 'user') d.textContent = text;
  else d.innerHTML = renderMessage(text); // renderMessage escapes everything
  $('log').append(d);
  scrollDown();
  return d;
}

// Label lives inside the AI bubble so its right edge matches the bubble's.
function addModel(bubble, model) {
  const name = modelLabel(model);
  if (!name || !bubble) return;
  const d = document.createElement('div');
  d.className = 'ai-model';
  d.textContent = name;
  bubble.append(d);
  scrollDown();
}

function clearLog() {
  $('log').replaceChildren();
  const p = document.createElement('p');
  p.className = 'hello';
  p.id = 'hello';
  p.textContent = '궁금한 것을 물어보세요. 코드를 붙여 넣고 “왜 안 돼요?” 하고 물어도 돼요.';
  $('log').append(p);
}

function updateInput() {
  const s = lengthState($('input').value);
  $('count').textContent = s.label;
  $('count').classList.toggle('over', s.over);
  $('sendBtn').disabled = streaming || s.empty || s.over;
  if (s.over) showNotice(TOO_LONG);
  else if ($('notice').textContent === TOO_LONG) showNotice('');
}

function setStreaming(on) {
  streaming = on;
  $('sendBtn').textContent = on ? '답하는 중…' : '보내기';
  document.querySelectorAll('#convItems button, #newBtn').forEach((b) => { b.disabled = on; });
  updateInput();
}

function setMode(m) {
  mode = m;
  $('modeChat').setAttribute('aria-pressed', String(m === 'chat'));
  $('modeCode').setAttribute('aria-pressed', String(m === 'code'));
}

function renderList() {
  const ul = $('convItems');
  ul.replaceChildren();
  if (!convs.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = '아직 대화가 없어요';
    ul.append(li);
    return;
  }
  for (const c of convs) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = convTitle(c);
    b.title = convTitle(c);
    b.dataset.id = c.id;
    if (c.id === ctl.state.convId) b.setAttribute('aria-current', 'true');
    b.disabled = streaming;
    li.append(b);
    ul.append(li);
  }
}

async function fetchList() {
  const { data, error } = await sb.from('conversations').select('id,title,created_at')
    .eq('student_id', me.id).order('created_at', { ascending: false });
  return error ? null : (data ?? []);
}

function toast(t) {
  const el = $('toast');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 4000);
}

async function openConv(id) {
  const seq = ++loadSeq;
  showNotice('');
  ctl.open(id);
  renderList();
  closeDrawer();
  const { data, error } = await sb.from('messages').select('role,content,created_at,model')
    .eq('conversation_id', id).in('role', ['user', 'assistant']).eq('blocked', false)
    .order('created_at');
  if (seq !== loadSeq) return;
  clearLog();
  if (error) { showNotice(LOAD_FAIL); return; }
  for (const m of data ?? []) {
    const b = addBubble(m.role, m.content);
    if (m.role === 'assistant') addModel(b, m.model);
  }
}

function newConv() {
  loadSeq++;
  ctl.reset();
  clearLog();
  showNotice('');
  renderList();
  closeDrawer();
  $('input').focus();
}

function closeDrawer() {
  $('convList').classList.remove('open');
  $('listToggle').setAttribute('aria-expanded', 'false');
}

let bubble = null;
let raf = 0;
let pending = '';
const paint = () => { raf = 0; if (bubble) { bubble.innerHTML = renderMessage(pending); scrollDown(); } };

const ctl = createController({
  stream: (body, onDelta) => chatStream(body, onDelta),
  fetchList,
  ui: {
    notice: showNotice,
    streaming: setStreaming,
    userBubble: (t) => addBubble('user', t),
    aiStart: () => { pending = ''; bubble = addBubble('ai', ''); },
    aiText: (t) => { pending = t; if (!raf) raf = requestAnimationFrame(paint); },
    aiModel: (m) => { if (raf) cancelAnimationFrame(raf); paint(); addModel(bubble, m); },
    aiCut: () => { if (raf) cancelAnimationFrame(raf); paint(); bubble?.classList.add('cut'); },
    discard: () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      bubble?.remove();
      $('log').lastElementChild?.remove();
      bubble = null;
    },
    hello: () => { if (!$('log').children.length) clearLog(); },
    clearInput: () => { $('input').value = ''; },
    restoreInput: (t) => { $('input').value = t; updateInput(); },
    remaining: (r) => { remaining = r; $('remain').textContent = remainingText(r); },
    list: (l) => { convs = l; renderList(); },
    listFailed: (had) => {
      if (had) { toast(LIST_FAIL); return; }
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = LOAD_FAIL;
      $('convItems').replaceChildren(li);
    },
    logoutSoon: () => setTimeout(async () => { await logout(); location.href = '/'; }, 3000),
  },
});

async function send() {
  const raw = $('input').value;
  await ctl.send(raw, mode);
  $('input').focus();
}

async function copyCode(btn) {
  const code = btn.closest('.code')?.querySelector('code');
  if (!code) return;
  const t = code.textContent.replace(/\n$/, '');
  let label = '복사됨';
  try { await navigator.clipboard.writeText(t); } catch { label = '복사 안 됨'; }
  btn.textContent = label;
  setTimeout(() => { btn.textContent = '복사'; }, 1500);
}

async function init() {
  me = await requireStudent();
  if (me.grade_group === 'elem') { location.href = '/invent/'; return; }
  aiBanner();
  $('logoutBtn').addEventListener('click', async () => { await logout(); location.href = '/'; });
  $('listToggle').addEventListener('click', () => {
    const open = $('convList').classList.toggle('open');
    $('listToggle').setAttribute('aria-expanded', String(open));
  });
  $('newBtn').addEventListener('click', newConv);
  $('convItems').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-id]');
    if (b && !streaming) openConv(b.dataset.id);
  });
  $('log').addEventListener('click', (e) => {
    const b = e.target.closest('.copy');
    if (b) copyCode(b);
  });
  $('modeChat').addEventListener('click', () => setMode('chat'));
  $('modeCode').addEventListener('click', () => setMode('code'));
  $('input').addEventListener('input', updateInput);
  $('input').addEventListener('keydown', (e) => {
    if (sendKey(e)) { e.preventDefault(); send(); }
  });
  $('form').addEventListener('submit', (e) => { e.preventDefault(); send(); });
  // 시제품 가이드 등에서 넘긴 질문 머리말 (?q=). 새로고침해도 다시 채우지 않도록 주소에서 지움.
  const pre = queryPrefill(location.search);
  if (pre) {
    $('input').value = pre;
    history.replaceState(null, '', location.pathname);
    $('input').focus();
  }
  updateInput();
  ctl.setList([]);
  await ctl.refresh();
}

init();
