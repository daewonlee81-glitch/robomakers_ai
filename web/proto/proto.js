import { requireStudent, logout } from '../app.js';
import {
  CHAPTERS, isOlder, checksFor, progress, CMP_ROWS, CELL_MAX, CANDS, loadState, saveState, cmpToText, askUrl,
} from './model.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) n.append(k);
  return n;
};

let me;
let state;
let warned = false;

function save() {
  if (saveState(localStorage, me.id, state) || warned) return;
  warned = true;
  const t = $('toast');
  t.textContent = '이 컴퓨터에 저장되지 않아요. 체크한 내용은 화면을 닫으면 사라져요.';
  t.hidden = false;
  setTimeout(() => { t.hidden = true; }, 5000);
}

function renderToc() {
  const p = progress(state, me.grade_group);
  $('toc').replaceChildren(...CHAPTERS.map((c) => {
    const { done, total } = p[c.id];
    const a = el('a', { href: `#ch-${c.id}` }, el('span', { className: 'n', textContent: `${c.no}장` }), ` ${c.title} `);
    a.append(el('span', { className: `cnt${done === total ? ' all' : ''}`, textContent: `${done}/${total}` }));
    return el('li', {}, a);
  }));
}

function renderChecks() {
  for (const ul of document.querySelectorAll('ul.checks')) {
    ul.replaceChildren(...checksFor(ul.dataset.ch, me.grade_group).map((c) => {
      const box = el('input', { type: 'checkbox', id: `c-${c.id}`, checked: state.checks[c.id] === true });
      box.dataset.id = c.id;
      return el('li', {}, box, el('label', { htmlFor: box.id, textContent: c.text }));
    }));
  }
}

function renderCmp() {
  const head = $('cmp').tHead.rows[0];
  const body = $('cmp').tBodies[0];
  for (let i = 0; i < CANDS; i++) {
    const inp = el('input', { type: 'text', maxLength: CELL_MAX, value: state.cmp.names[i], placeholder: `후보 ${i + 1} 이름` });
    inp.setAttribute('aria-label', `후보 ${i + 1} 이름`);
    inp.dataset.name = String(i);
    head.append(el('th', { scope: 'col' }, inp));
  }
  body.replaceChildren(...CMP_ROWS.map((r) => {
    const tr = el('tr', {}, el('th', { scope: 'row', textContent: r.label }));
    for (let i = 0; i < CANDS; i++) {
      const inp = el('input', { type: 'text', maxLength: CELL_MAX, value: state.cmp.rows[r.id][i] });
      inp.setAttribute('aria-label', `후보 ${i + 1} ${r.label}`);
      inp.dataset.row = r.id;
      inp.dataset.i = String(i);
      tr.append(el('td', {}, inp));
    }
    return tr;
  }));
  $('why').value = state.cmp.why;
}

async function copyCmp() {
  const t = cmpToText(state.cmp);
  const msg = $('copied');
  if (!t) { msg.textContent = '후보 이름을 먼저 써 주세요'; return; }
  try {
    await navigator.clipboard.writeText(t);
    msg.textContent = '복사했어요. 발명 노트에 붙여 넣어요';
  } catch {
    msg.textContent = '복사 안 됨';
  }
}

function applyGrade() {
  const older = isOlder(me.grade_group);
  for (const n of document.querySelectorAll('[data-for]')) n.hidden = n.dataset.for !== (older ? 'older' : 'elem');
  $('robotLink').hidden = !older;
  for (const a of document.querySelectorAll('a.ask')) {
    a.hidden = !older;
    if (older) a.href = askUrl(a.dataset.ch);
  }
  for (const p of document.querySelectorAll('.ask-teacher:not(.show)')) p.hidden = older;
}

(async () => {
  me = await requireStudent();
  state = loadState(localStorage, me.id);
  $('logoutBtn').addEventListener('click', async () => { await logout(); location.href = '/'; });
  applyGrade();
  renderChecks();
  renderCmp();
  renderToc();

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('ul.checks input[type=checkbox]')) {
      if (t.checked) state.checks[t.dataset.id] = true;
      else delete state.checks[t.dataset.id];
      save();
      renderToc();
    }
  });
  $('ch-parts').addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.name !== undefined) state.cmp.names[Number(t.dataset.name)] = t.value;
    else if (t.dataset.row) state.cmp.rows[t.dataset.row][Number(t.dataset.i)] = t.value;
    else if (t.id === 'why') state.cmp.why = t.value;
    else return;
    $('copied').textContent = '';
    save();
  });
  $('copyCmp').addEventListener('click', copyCmp);
})();
