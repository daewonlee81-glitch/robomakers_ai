import { sb, requireStudent, chatStream, aiBanner, logout } from '../app.js';
import { renderMessage, lengthState, remainingText, convTitle, sendKey, TOO_LONG } from './render.js';

const $ = (id) => document.getElementById(id);
const MODES = { chat: 'robot_chat', code: 'robot_code' };
const LOAD_FAIL = '불러오지 못했어요. 인터넷 연결을 확인하고 다시 해 볼까요?';
const RETRY_HINT = '답변이 끊겼어요. 다시 해 볼까요? 위 글은 그대로 두었어요. 보낸 글을 다시 보내면 돼요.';

let me = null;
let convId = null;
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
    if (c.id === convId) b.setAttribute('aria-current', 'true');
    b.disabled = streaming;
    li.append(b);
    ul.append(li);
  }
}

async function loadList() {
  const { data, error } = await sb.from('conversations').select('id,title,created_at')
    .eq('student_id', me.id).order('created_at', { ascending: false });
  if (error) {
    $('convItems').innerHTML = '';
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = LOAD_FAIL;
    $('convItems').append(li);
    return;
  }
  convs = data ?? [];
  renderList();
}

async function openConv(id) {
  const seq = ++loadSeq;
  showNotice('');
  convId = id;
  renderList();
  closeDrawer();
  const { data, error } = await sb.from('messages').select('role,content,created_at')
    .eq('conversation_id', id).in('role', ['user', 'assistant']).eq('blocked', false)
    .order('created_at');
  if (seq !== loadSeq) return;
  clearLog();
  if (error) { showNotice(LOAD_FAIL); return; }
  for (const m of data ?? []) addBubble(m.role, m.content);
}

function newConv() {
  loadSeq++;
  convId = null;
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

async function send() {
  if (streaming) return;
  const raw = $('input').value;
  const s = lengthState(raw);
  if (s.empty) return;
  if (s.over) { showNotice(TOO_LONG); return; }
  showNotice('');
  const wasNew = !convId;
  addBubble('user', raw);
  $('input').value = '';
  const bubble = addBubble('ai', '');
  let text = '';
  let raf = 0;
  const paint = () => { raf = 0; bubble.innerHTML = renderMessage(text); scrollDown(); };
  setStreaming(true);
  const body = { feature: MODES[mode], text: raw };
  if (convId) body.conversationId = convId;
  let res;
  try {
    res = await chatStream(body, (d) => { text += d; if (!raf) raf = requestAnimationFrame(paint); });
  } catch {
    res = { error: { code: 'network', message: RETRY_HINT } };
  }
  if (raf) cancelAnimationFrame(raf);
  paint();
  if (res.done) {
    const d = res.done;
    if (d.remaining) remaining = d.remaining;
    $('remain').textContent = remainingText(remaining);
    if (d.conversationId && d.conversationId !== convId) convId = d.conversationId;
    setStreaming(false);
    if (wasNew || !convs.some((c) => c.id === convId)) await loadList();
    else renderList();
    $('input').focus();
    return;
  }
  const err = res.error ?? { code: 'server', message: '' };
  if (err.code === 'network' && text) {
    bubble.classList.add('cut');
    showNotice(RETRY_HINT);
  } else {
    if (!text) { bubble.remove(); $('log').lastElementChild?.remove(); }
    $('input').value = raw; // keep their writing so nothing is lost
    showNotice(err.message);
  }
  setStreaming(false);
  if (convId === null && wasNew) renderList();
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
  updateInput();
  await loadList();
}

init();
