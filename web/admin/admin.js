import { sb, requireStudent, logout } from '../app.js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config.js';
import { formatSize, formatDate } from '/submit/model.js';
import { modelLabel } from '../model_label.js';
import {
  GRADE_LABEL, FEATURES, FEATURE_LABEL, MAX_ROWS, parseRows, pinsToTsv, createErrorText, formatUSD, formatKRW,
  budgetState, kstDayStart, todayUsage, groupCosts, parseLimitsInput, limitsText, settingsPatch, inventionView,
  errorText, purgeMore, FLAG_SELECT, flagView, GRADE_BUTTONS, parseGrade, nextCode, validateStudent, kstDateString,
} from './model.js';

const $ = (id) => document.getElementById(id);
// Everything from the DB goes through textContent (h() never sets innerHTML).
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c);
  return e;
}
const td = (v, cls) => h('td', { text: v ?? '', class: cls });
const KST_FMT = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const fmtTime = (iso) => KST_FMT.format(new Date(iso));

// ---------- status line
let statusTimer = 0;
function say(text, isErr = false) {
  const s = $('status');
  s.textContent = text || '';
  s.hidden = !text;
  s.classList.toggle('err', isErr);
  clearTimeout(statusTimer);
  if (text && !isErr) statusTimer = setTimeout(() => say(''), 5000);
}

// ---------- admin function
async function api(action, body = {}) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return { ok: false, status: 401, error: '다시 로그인해 주세요.' };
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, apikey: SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ action, ...body }),
    });
  } catch {
    return { ok: false, status: 0, error: '인터넷 연결을 확인하고 다시 해 보세요.' };
  }
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok) return { ok: false, status: res.status, error: errorText(res.status, data) };
  return { ok: true, data };
}

/** Run an admin action; on failure show the server's text and resolve null. */
async function act(action, body, okText) {
  const r = await api(action, body);
  if (!r.ok) { say(r.error, true); return null; }
  if (okText) say(okText);
  return r.data ?? {};
}

// ---------- reads
const PAGE = 1000;
async function fetchAll(build) {
  const out = [];
  for (let i = 0; ; i += PAGE) {
    const { data, error } = await build().range(i, i + PAGE - 1);
    if (error) throw new Error(error.message || 'query');
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}
const LOAD_FAIL = '불러오지 못했어요. 인터넷 연결을 확인하고 다시 해 보세요.';
async function guard(fn) {
  try { return await fn(); } catch { say(LOAD_FAIL, true); return null; }
}

// ---------- dialog (in-page; no window.confirm / alert)
const dlg = $('dlg');
let dlgDone = null;
function ask({ title, body, ok = '확인', danger = false, noCancel = false, validate }) {
  $('dlgTitle').textContent = title;
  const box = $('dlgBody');
  box.replaceChildren(...[].concat(body ?? []));
  $('dlgOk').textContent = ok;
  $('dlgOk').className = danger ? 'btn d' : 'btn b';
  $('dlgCancel').hidden = noCancel;
  $('dlgErr').hidden = true;
  return new Promise((resolve) => {
    dlgDone = (v) => { dlgDone = null; if (dlg.open) dlg.close(); resolve(v); };
    dlgValidate = validate ?? null;
    dlg.showModal();
  });
}
let dlgValidate = null;
$('dlgCancel').addEventListener('click', () => dlgDone?.(null));
dlg.addEventListener('cancel', (e) => { e.preventDefault(); dlgDone?.(null); });
$('dlgForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const r = dlgValidate ? dlgValidate() : { value: true };
  if (r.error) { $('dlgErr').textContent = r.error; $('dlgErr').hidden = false; return; }
  dlgDone?.(r.value);
});

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// ---------- tabs
const loaded = new Set();
const loaders = { students: loadStudents, chats: loadChatsTab, cost: loadCost, flags: loadFlags, submissions: loadSubmissions, settings: loadSettings };
function showTab(name, focus = false) {
  for (const t of document.querySelectorAll('.tab')) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(`panel-${t.dataset.tab}`).hidden = !on;
    if (on && focus) t.focus();
  }
  if (!loaded.has(name)) { loaded.add(name); loaders[name](); }
}
const tabs = [...document.querySelectorAll('.tab')];
for (const t of tabs) {
  t.addEventListener('click', () => showTab(t.dataset.tab));
  t.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(t);
    const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : -1;
    if (j >= 0) { e.preventDefault(); showTab(tabs[j].dataset.tab, true); }
  });
}

// ====================================================== 학생
let students = [];
let classes = [];
let usage = {};
const className = (id) => classes.find((c) => c.id === id)?.name ?? '';

async function loadStudents() {
  const r = await guard(async () => {
    const [st, cl, msgs] = await Promise.all([
      fetchAll(() => sb.from('students').select('id,code,nickname,class_id,grade_group,role,active,consent_on,daily_limits').eq('role', 'student').order('code')),
      fetchAll(() => sb.from('classes').select('id,name,project_end_date').order('name')),
      fetchAll(() => sb.from('messages').select('student_id,feature,role,blocked,created_at').eq('role', 'user').eq('blocked', false).gte('created_at', kstDayStart().toISOString()).order('id')),
    ]);
    return { st, cl, msgs };
  });
  if (!r) { $('studentRows').replaceChildren(h('tr', {}, h('td', { colspan: 11, class: 'empty', text: LOAD_FAIL }))); loaded.delete('students'); return; }
  students = r.st; classes = r.cl; usage = todayUsage(r.msgs);
  renderStudents();
  refreshAddForm();
}

function renderStudents() {
  const rows = students.map((s) => {
    const u = usage[s.id] ?? { invent: 0, robot_chat: 0, robot_code: 0 };
    const tr = h('tr', { class: s.active ? '' : 'off' },
      td(s.code), td(s.nickname), td(className(s.class_id)), td(GRADE_LABEL[s.grade_group] ?? ''),
      td(s.active ? '활성' : '정지'), td(s.consent_on ?? '없음'), td(limitsText(s.daily_limits)),
      td(u.invent, 'num'), td(u.robot_chat, 'num'), td(u.robot_code, 'num'),
      h('td', {}, h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn s', text: 'PIN 초기화', onclick: () => resetPin(s) }),
        h('button', { type: 'button', class: 'btn s', text: s.active ? '정지' : '해제', onclick: () => toggleActive(s) }),
        h('button', { type: 'button', class: 'btn s', text: '동의일', onclick: () => editConsent(s) }),
        h('button', { type: 'button', class: 'btn s', text: '한도', onclick: () => editLimits(s) }),
        h('button', { type: 'button', class: 'btn s d', text: '삭제', onclick: () => deleteStudent(s) }))));
    return tr;
  });
  $('studentRows').replaceChildren(...(rows.length ? rows : [h('tr', {}, h('td', { colspan: 11, class: 'empty', text: '아직 학생이 없어요. 위 「학생 추가」로 만들어 보세요.' }))]));
}

async function resetPin(s) {
  const yes = await ask({ title: 'PIN 초기화', body: h('p', { text: `${s.code} ${s.nickname} 학생의 비밀번호를 새로 만들까요? 열려 있는 화면은 로그아웃돼요.` }), ok: '새 PIN 만들기' });
  if (!yes) return;
  const d = await act('reset_pin', { student_id: s.id });
  if (!d) return;
  const body = [h('p', { text: `${s.code} 새 PIN` }), h('p', { class: 'pin', id: 'newPin', text: d.pin }),
    h('p', { class: 'alert', text: 'PIN은 지금 한 번만 보여요. 닫기 전에 적어 두세요.' })];
  if (d.warning === 'sessions_not_revoked') body.push(h('p', { class: 'alert', text: '이미 열려 있는 로그인은 끊지 못했어요. 학생에게 다시 로그인하게 해 주세요.' }));
  body.push(h('button', { type: 'button', class: 'btn', text: '복사', onclick: async (e) => { e.target.textContent = (await copyText(d.pin)) ? '복사됨' : '복사하지 못했어요'; } }));
  await ask({ title: 'PIN 초기화 완료', body, ok: '닫기', noCancel: true });
}

async function toggleActive(s) {
  if (await act('set_active', { student_id: s.id, active: !s.active }, s.active ? '정지했어요' : '정지를 풀었어요')) await loadStudents();
}

async function editConsent(s) {
  const inp = h('input', { type: 'date', id: 'consentInp', value: s.consent_on ?? '' });
  const v = await ask({ title: `동의일 · ${s.code}`, body: [h('label', { for: 'consentInp', text: '동의서를 받은 날 (비우면 없음)' }), inp], ok: '저장', validate: () => ({ value: { date: inp.value || null } }) });
  if (!v) return;
  if (await act('set_consent', { student_id: s.id, consent_on: v.date }, '동의일을 저장했어요')) await loadStudents();
}

async function editLimits(s) {
  const cur = s.daily_limits ?? {};
  const ins = FEATURES.map((k) => h('input', { type: 'number', min: '0', step: '1', 'data-k': k, value: cur[k] ?? '' }));
  const labels = FEATURES.map((k, i) => h('label', {}, `${FEATURE_LABEL[k]} `, ins[i]));
  const res = await ask({
    title: `하루 한도 · ${s.code}`,
    body: [h('p', { class: 'hint', text: '세 칸을 모두 비우면 기본값(설정 탭)을 써요.' }), ...labels],
    ok: '저장',
    validate: () => { const l = parseLimitsInput(...ins.map((i) => i.value)); return l && l.error ? { error: l.error } : { value: { limits: l } }; },
  });
  if (!res) return;
  if (await act('set_limits', { student_id: s.id, daily_limits: res.limits }, '한도를 저장했어요')) await loadStudents();
}

async function deleteStudent(s) {
  const yes = await ask({
    title: '학생 삭제',
    body: h('p', { text: `${s.code} ${s.nickname} 학생의 계정과 발명 노트·대화를 지워요. 되돌릴 수 없어요. 비용 기록은 남아요.` }),
    ok: '삭제', danger: true,
  });
  if (!yes) return;
  if (await act('delete_student', { student_id: s.id }, '삭제했어요. 그림 파일은 설정 탭의 「보관 기간 지난 그림 정리」로 지워져요.')) await loadStudents();
}


// ---- one-student add card
const APP_URL = 'https://ai.robomakers.co.kr';
let addGrade = '';
let addCodeEdited = false;
let addBusy = false;
let addSeq = 0;
let addLast = null;
const ADD_ERRS = { code: 'addCodeErr', nickname: 'addNickErr', class_name: 'addClassErr', grade: 'addGradeErr' };
const clearAddErrs = () => { for (const id of Object.values(ADD_ERRS)) $(id).textContent = ''; };
function setGrade(g) {
  addGrade = g;
  for (const b of $('addGrades').children) b.setAttribute('aria-pressed', String(b.textContent === g));
}
$('addGrades').replaceChildren(...GRADE_BUTTONS.map((g) => h('button', { type: 'button', class: 'btn', 'aria-pressed': 'false', text: g, onclick: () => setGrade(g) })));
function refreshAddForm() {
  $('addClassOptions').replaceChildren(...classes.map((c) => h('option', { value: c.name })));
  if (!addCodeEdited && !addBusy && $('addResult').hidden) $('addCode').value = nextCode(students.map((s) => s.code));
}
$('addCode').addEventListener('input', (e) => {
  const el = e.target;
  const { selectionStart: a, selectionEnd: z } = el;
  const up = el.value.toUpperCase();
  if (up !== el.value) { el.value = up; el.setSelectionRange(a, z); }
  addCodeEdited = true;
});
function showAddForm() {
  addSeq++;
  $('addResult').hidden = true;
  $('addForm').hidden = false;
  $('printCard').replaceChildren();
  $('addResCode').textContent = '';
  $('addResPin').textContent = '';
  $('addResNick').textContent = '';
  addLast = null;
}
function printCardFor(code, nickname, pin) {
  const row = (k, v, cls) => [h('dt', { text: k }), h('dd', { text: v, class: cls })];
  $('printCard').replaceChildren(h('div', { class: 'pc' },
    h('img', { src: '/assets/logo.png', alt: '' }),
    h('h2', { text: '로보메이커스 AI 도우미' }),
    h('dl', {}, ...row('접속 주소', APP_URL), ...row('코드', code, 'pin'), ...row('별명', nickname), ...row('PIN', pin, 'pin')),
    h('p', { text: 'PIN은 다른 사람에게 알려 주지 마세요' })));
}
async function submitAdd(e) {
  e.preventDefault();
  if (addBusy) return;
  clearAddErrs();
  const v = { code: $('addCode').value.trim().toUpperCase(), nickname: $('addNick').value.trim(), class_name: $('addClass').value.trim(), grade_group: parseGrade(addGrade) };
  const errs = validateStudent(v);
  const bad = Object.keys(errs);
  if (bad.length) {
    for (const k of bad) $(ADD_ERRS[k]).textContent = errs[k];
    const f = { code: 'addCode', nickname: 'addNick', class_name: 'addClass', grade: addGrade ? null : 'addGrades' }[bad[0]];
    if (f === 'addGrades') $('addGrades').firstElementChild?.focus(); else if (f) $(f).focus();
    return;
  }
  const wantConsent = $('addConsent').checked;
  addBusy = true;
  $('addSubmit').disabled = true;
  const r = await api('create_students', { rows: [v] });
  addBusy = false;
  $('addSubmit').disabled = false;
  if (!r.ok) { say(r.error, true); return; }
  const res = Array.isArray(r.data) ? r.data[0] : null;
  if (!res?.pin) { $('addCodeErr').textContent = createErrorText(res?.error); return; }
  const seq = ++addSeq;
  addLast = { code: v.code, pin: res.pin };
  $('addResCode').textContent = v.code;
  $('addResPin').textContent = res.pin;
  $('addResNick').textContent = v.nickname;
  $('addNote').textContent = '';
  $('addCopy').textContent = '복사';
  printCardFor(v.code, v.nickname, res.pin);
  $('addForm').hidden = true;
  $('addResult').hidden = false;
  addCodeEdited = false;
  await loadStudents(); // new id for the consent call, next code, table
  if (!wantConsent) return;
  const created = students.find((s) => s.code === v.code);
  const saved = created ? await api('set_consent', { student_id: created.id, consent_on: kstDateString() }) : { ok: false };
  const msg = '동의일을 저장하지 못했어요. 학생 표의 동의일 버튼으로 다시 저장해 주세요';
  if (!saved.ok) {
    if (seq === addSeq) $('addNote').textContent = msg;
    else say(`${v.code}: ${msg}`, true);
  }
  if (saved.ok) await loadStudents();
}
$('addForm').addEventListener('submit', submitAdd);
$('addCopy').addEventListener('click', async () => { if (addLast) $('addCopy').textContent = (await copyText(`${addLast.code}\t${addLast.pin}`)) ? '복사됨' : '복사하지 못했어요'; });
window.addEventListener('afterprint', () => document.body.classList.remove('print-card'));
$('addPrint').addEventListener('click', () => {
  document.body.classList.add('print-card');
  window.print();
});
$('addNext').addEventListener('click', () => {
  showAddForm();
  $('addNick').value = '';
  $('addConsent').checked = true;
  clearAddErrs();
  addCodeEdited = false;
  refreshAddForm();
  $('addNick').focus();
});

// ---- bulk add
let parsed = null;
function renderPreview() {
  parsed = parseRows($('bulkText').value);
  const box = $('bulkPreviewBox');
  if (!parsed.rows.length) { box.replaceChildren(h('p', { class: 'empty', text: '붙여 넣은 줄이 없어요.' })); $('bulkCreate').disabled = true; return; }
  const body = parsed.rows.map((r) => h('tr', { class: r.errors.length ? 'bad' : '' },
    td(r.line), td(r.payload.code), td(r.payload.nickname), td(r.payload.class_name), td(GRADE_LABEL[r.payload.grade_group] ?? ''),
    td(r.errors.length ? r.errors.join(', ') : '좋아요')));
  const head = h('p', { class: parsed.valid ? 'hint' : 'alert', text: parsed.tooMany ? `한 번에 ${MAX_ROWS}명까지 만들 수 있어요. (${parsed.rows.length}줄)` : parsed.valid ? `${parsed.rows.length}명을 만들 수 있어요.` : '고쳐야 할 줄이 있어요. 붙여 넣은 글을 고친 뒤 다시 미리보기를 눌러요.' });
  box.replaceChildren(head, h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, ...['줄', '코드', '별명', '반', '학년군', '확인'].map((x) => h('th', { text: x })))), h('tbody', {}, ...body)));
  $('bulkCreate').disabled = !parsed.valid;
}
let pinTsv = '';
async function createBulk() {
  if (!parsed?.valid) return;
  $('bulkCreate').disabled = true;
  const d = await act('create_students', { rows: parsed.rows.map((r) => r.payload) });
  if (!d) { $('bulkCreate').disabled = false; return; }
  const results = Array.isArray(d) ? d : [];
  pinTsv = pinsToTsv(results);
  const failed = results.filter((r) => !r.pin).length;
  $('pinTable').replaceChildren(h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, h('th', { text: '코드' }), h('th', { text: 'PIN' }))),
    h('tbody', {}, ...results.map((r) => h('tr', { class: r.pin ? '' : 'bad' }, td(r.code), r.pin ? h('td', { class: 'pin', text: r.pin }) : td(`만들지 못함: ${createErrorText(r.error)}`))))));
  $('pinResults').hidden = false;
  $('bulkText').value = '';
  $('bulkPreviewBox').replaceChildren();
  parsed = null;
  say(failed ? `${results.length - failed}명을 만들고 ${failed}명은 만들지 못했어요.` : `${results.length}명을 만들었어요.`);
  await loadStudents();
}
$('bulkToggle').addEventListener('click', () => { const open = $('bulk').hidden; $('bulk').hidden = !open; $('bulkToggle').setAttribute('aria-expanded', String(open)); });
$('bulkPreview').addEventListener('click', renderPreview);
$('bulkText').addEventListener('input', () => { $('bulkCreate').disabled = true; });
$('bulkCreate').addEventListener('click', createBulk);
$('pinCopy').addEventListener('click', async () => { $('pinCopy').textContent = (await copyText(pinTsv)) ? '복사됨' : '복사하지 못했어요 · 표를 직접 선택해 복사해 주세요'; });
$('pinClose').addEventListener('click', () => { $('pinResults').hidden = true; $('pinTable').replaceChildren(); pinTsv = ''; $('pinCopy').textContent = '표 복사'; });
$('studentsReload').addEventListener('click', loadStudents);

// ====================================================== 대화
async function loadChatsTab() {
  if (!students.length) {
    const st = await guard(() => fetchAll(() => sb.from('students').select('id,code,nickname').eq('role', 'student').order('code')));
    if (!st) { loaded.delete('chats'); return; }
    students = st.map((s) => ({ active: true, ...s }));
  }
  const sel = $('chatStudent');
  sel.replaceChildren(h('option', { value: '', text: '학생을 골라요' }), ...students.map((s) => h('option', { value: s.id, text: `${s.code} ${s.nickname}`.trim() })));
}

let chatSeq = 0;
async function pickStudent(id) {
  const seq = ++chatSeq;
  $('convMsgs').replaceChildren();
  $('convList').replaceChildren();
  if (!id) { $('inventBox').replaceChildren(h('span', { class: 'empty', text: '학생을 고르면 보여요.' })); return; }
  $('inventBox').replaceChildren(h('span', { class: 'empty', text: '불러오고 있어요…' }));
  const r = await guard(async () => {
    const [inv, conv] = await Promise.all([
      sb.from('inventions').select('id,title,data,ai,updated_at').eq('student_id', id).order('updated_at', { ascending: false }).limit(1),
      sb.from('conversations').select('id,title,created_at').eq('student_id', id).order('created_at', { ascending: false }).limit(50),
    ]);
    if (inv.error || conv.error) throw new Error('q');
    return { inv: inv.data?.[0] ?? null, conv: conv.data ?? [] };
  });
  if (seq !== chatSeq) return;
  if (!r) { $('inventBox').replaceChildren(h('span', { class: 'empty', text: LOAD_FAIL })); return; }
  renderInvention(r.inv);
  $('convList').replaceChildren(...(r.conv.length ? r.conv.map((c) => h('li', {}, h('button', { type: 'button', class: 'btn s', text: `${fmtTime(c.created_at)} ${c.title || '(제목 없음)'}`, onclick: (e) => openConv(c.id, e.currentTarget) }))) : [h('li', { class: 'empty', text: '로봇 대화가 없어요.' })]));
}

function renderInvention(row) {
  const box = $('inventBox');
  if (!row) { box.replaceChildren(h('span', { class: 'empty', text: '발명 노트가 없어요.' })); return; }
  const v = inventionView(row);
  box.replaceChildren(h('p', {}, h('b', { text: v.title || '(제목 없음)' }), h('small', { text: `  수정 ${fmtTime(row.updated_at)}` })),
    ...v.steps.map((s) => h('div', { class: 'step' },
      h('h4', { text: s.name }),
      s.text ? h('p', { text: s.text }) : h('p', { class: 'none', text: '(비어 있어요)' }),
      s.ai ? h('div', { class: 'aifb' }, h('b', { text: 'AI 피드백' }), h('span', { text: s.ai })) : null)));
}

let convSeq = 0;
async function openConv(id, btn) {
  const seq = ++convSeq;
  for (const b of $('convList').querySelectorAll('.btn')) b.removeAttribute('aria-current');
  btn.setAttribute('aria-current', 'true');
  $('convMsgs').replaceChildren(h('span', { class: 'empty', text: '불러오고 있어요…' }));
  const rows = await guard(() => fetchAll(() => sb.from('messages').select('id,role,content,blocked,created_at,model').eq('conversation_id', id).in('role', ['user', 'assistant']).order('id')));
  if (seq !== convSeq) return;
  if (!rows) { $('convMsgs').replaceChildren(h('span', { class: 'empty', text: LOAD_FAIL })); return; }
  $('convMsgs').replaceChildren(...(rows.length ? rows.flatMap((m) => {
    const label = m.role === 'assistant' ? modelLabel(m.model) : '';
    return [h('div', { class: `m ${m.role}${m.blocked ? ' blocked' : ''}`, text: m.content }, ...(label ? [h('div', { class: 'ai-model', text: label })] : []))];
  }) : [h('span', { class: 'empty', text: '메시지가 없어요.' })]));
}
$('chatStudent').addEventListener('change', (e) => pickStudent(e.target.value));

// ====================================================== 비용
const monthLabel = (m) => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;
function costTable(el, head, rows) {
  el.replaceChildren(h('thead', {}, h('tr', {}, ...head.map((x, i) => h('th', { text: x, class: i ? 'num' : '' })))),
    h('tbody', {}, ...(rows.length ? rows.map((r) => h('tr', {}, ...r.map((c, i) => td(c, i ? 'num' : '')))) : [h('tr', {}, h('td', { colspan: head.length, class: 'empty', text: '기록이 없어요.' }))])));
}
const usdKrw = (v) => `${formatUSD(v)} (${formatKRW(v)})`;

async function loadCost() {
  const r = await guard(async () => {
    const [rpc, set, arch, msgs, st] = await Promise.all([
      sb.rpc('cost_this_month'),
      sb.from('settings').select('value').eq('id', 1).maybeSingle(),
      sb.from('cost_archive').select('month,cost_usd'),
      fetchAll(() => sb.from('messages').select('student_id,feature,cost_usd,created_at').order('id')),
      fetchAll(() => sb.from('students').select('id,code,nickname').order('code')),
    ]);
    if (rpc.error || set.error || arch.error) throw new Error('q');
    return { total: Number(rpc.data) || 0, budget: Number(set.data?.value?.monthly_budget_usd) || 0, arch: arch.data ?? [], msgs, st };
  });
  if (!r) { loaded.delete('cost'); return; }
  const b = budgetState(r.total, r.budget);
  $('costTotal').textContent = `${usdKrw(r.total)} / 예산 ${formatUSD(r.budget)} (${formatKRW(r.budget)})`;
  $('meterFill').style.width = `${b.pct}%`;
  $('meterFill').className = `fill${b.level === 'ok' ? '' : ` ${b.level}`}`;
  $('meter').setAttribute('aria-valuenow', String(b.pct));
  $('costNote').textContent = `예산의 ${b.pct}%를 썼어요. 원화는 1달러 = 1,400원으로 계산한 대략의 값이에요.`;
  const g = groupCosts(r.msgs, r.arch);
  const nameOf = (id) => { if (!id) return '(삭제된 학생)'; const s = r.st.find((x) => x.id === id); return s ? `${s.code} ${s.nickname}`.trim() : id.slice(0, 8); };
  costTable($('costStudents'), ['학생', '이번 달'], g.byStudent.map((x) => [nameOf(x.id), usdKrw(x.cost)]));
  costTable($('costFeatures'), ['기능', '이번 달'], g.byFeature.map((x) => [FEATURE_LABEL[x.feature] ?? x.feature, usdKrw(x.cost)]));
  costTable($('costMonths'), ['달', '합계'], g.months.map((x) => [monthLabel(x.month), usdKrw(x.cost)]));
}
$('costReload').addEventListener('click', loadCost);

// ====================================================== 차단 기록
async function loadFlags() {
  const rows = await guard(async () => {
    // 걸린 글 자체도 함께 (flags.message_id → messages): 새 대화의 첫 글이나 발명 노트 글은 대화 탭에 안 보이므로
    const { data, error } = await sb.from('flags').select(FLAG_SELECT).order('created_at', { ascending: false }).limit(200);
    if (error) throw new Error('q');
    return data ?? [];
  });
  if (!rows) { loaded.delete('flags'); return; }
  $('flagRows').replaceChildren(...(rows.length ? rows.map((f) => {
    const v = flagView(f);
    return h('tr', { class: f.reviewed ? 'off' : '' },
      td(fmtTime(f.created_at)), td(v.code), td(v.direction), td(v.feature),
      h('td', {}, h('div', { class: `flag-text${v.hasContent ? '' : ' empty'}`, text: v.content })), td(v.reason),
      h('td', {}, f.reviewed ? h('span', { text: '확인함' }) : h('button', { type: 'button', class: 'btn s', text: '확인함', onclick: async () => { if (await act('review_flag', { flag_id: f.id }, '확인했어요')) loadFlags(); } })));
  })
    : [h('tr', {}, h('td', { colspan: 7, class: 'empty', text: '차단 기록이 없어요.' }))]));
}
$('flagsReload').addEventListener('click', loadFlags);

// ====================================================== 설정
const DEFAULTS = { daily_limits: { invent: 30, robot_chat: 60, robot_code: 15 }, hours: { start: 7, end: 23 }, monthly_budget_usd: 40, max_input_chars: 12000, models: { haiku: '', sonnet: '' } };
function fillSettings(v = {}) {
  const s = { ...DEFAULTS, ...v, daily_limits: { ...DEFAULTS.daily_limits, ...v.daily_limits }, hours: { ...DEFAULTS.hours, ...v.hours }, models: { ...DEFAULTS.models, ...v.models } };
  $('sInvent').value = s.daily_limits.invent; $('sChat').value = s.daily_limits.robot_chat; $('sCode').value = s.daily_limits.robot_code;
  $('sStart').value = s.hours.start; $('sEnd').value = s.hours.end;
  $('sBudget').value = s.monthly_budget_usd; $('sMax').value = s.max_input_chars;
  $('sHaiku').value = s.models.haiku; $('sSonnet').value = s.models.sonnet;
}
async function loadSettings() {
  const r = await guard(async () => {
    const [set, cl] = await Promise.all([sb.from('settings').select('value').eq('id', 1).maybeSingle(), sb.from('classes').select('id,name,project_end_date').order('name')]);
    if (set.error || cl.error) throw new Error('q');
    return { value: set.data?.value ?? {}, cl: cl.data ?? [] };
  });
  if (!r) { loaded.delete('settings'); return; }
  fillSettings(r.value);
  classes = r.cl;
  renderClasses();
}
function renderClasses() {
  $('classList').replaceChildren(...(classes.length ? classes.map((c) => {
    const inp = h('input', { type: 'date', value: c.project_end_date ?? '', 'aria-label': `${c.name} 프로젝트 종료일` });
    return h('li', {}, h('b', { text: c.name }), inp, h('button', { type: 'button', class: 'btn s', text: '저장', onclick: async () => {
      if (await act('set_class_end', { class_id: c.id, project_end_date: inp.value || null }, '종료일을 저장했어요')) c.project_end_date = inp.value || null;
    } }));
  }) : [h('li', { class: 'empty', text: '반이 없어요. 학생을 일괄 추가할 때 반 이름을 적으면 만들어져요.' })]));
}
$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const patch = settingsPatch({ invent: $('sInvent').value, robot_chat: $('sChat').value, robot_code: $('sCode').value, start: $('sStart').value, end: $('sEnd').value, budget: $('sBudget').value, maxChars: $('sMax').value, haiku: $('sHaiku').value, sonnet: $('sSonnet').value });
  const err = $('settingsErr');
  if (patch.error) { err.textContent = patch.error; err.hidden = false; return; }
  err.hidden = true;
  $('settingsSave').disabled = true;
  const r = await api('update_settings', { patch });
  $('settingsSave').disabled = false;
  if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
  if (r.data?.settings) fillSettings(r.data.settings);
  say('설정을 저장했어요');
});
$('purgeBtn').addEventListener('click', async () => {
  $('purgeBtn').disabled = true;
  let students = 0; let removed = 0;
  for (let i = 0; i < 50; i++) {
    const d = await act('purge_storage', {});
    if (!d) { $('purgeBtn').disabled = false; return; }
    students += d.students ?? 0; removed += d.removed ?? 0;
    $('purgeOut').textContent = `정리하고 있어요… 학생 ${students}명, 파일 ${removed}개`;
    if (!purgeMore(d)) break;
  }
  $('purgeBtn').disabled = false;
  $('purgeOut').textContent = students ? `끝났어요. 학생 ${students}명, 파일 ${removed}개를 지웠어요.` : '정리할 것이 없어요.';
});

// ====================================================== 제출물
let subRows = [], subStudents = [], subClasses = [], subConfirm = null;
async function loadSubmissions() {
  const r = await guard(async () => {
    const [rows, st, cl] = await Promise.all([
      fetchAll(() => sb.from('submissions').select('id,student_id,path,file_name,ext,size_bytes,memo,created_at').order('created_at', { ascending: false })),
      fetchAll(() => sb.from('students').select('id,code,nickname,class_id').eq('role', 'student').order('code')),
      fetchAll(() => sb.from('classes').select('id,name').order('name')),
    ]);
    return { rows, st, cl };
  });
  if (!r) { loaded.delete('submissions'); return; }
  subRows = r.rows; subStudents = r.st; subClasses = r.cl; subConfirm = null;
  const cur = $('subClass').value;
  $('subClass').replaceChildren(h('option', { value: '', text: '전체' }), ...subClasses.map((c) => h('option', { value: c.id, text: c.name })));
  $('subClass').value = subClasses.some((c) => c.id === cur) ? cur : '';
  fillSubStudents();
}
function fillSubStudents() {
  const cid = $('subClass').value, cur = $('subStudent').value;
  const list = subStudents.filter((s) => !cid || s.class_id === cid);
  $('subStudent').replaceChildren(h('option', { value: '', text: '전체' }), ...list.map((s) => h('option', { value: s.id, text: `${s.code} · ${s.nickname}` })));
  $('subStudent').value = list.some((s) => s.id === cur) ? cur : '';
  renderSubs();
}
function renderSubs() {
  const cid = $('subClass').value, sid = $('subStudent').value;
  const byId = new Map(subStudents.map((s) => [s.id, s]));
  const rows = subRows.filter((x) => (!sid || x.student_id === sid) && (!cid || byId.get(x.student_id)?.class_id === cid));
  $('subRows').replaceChildren(...(rows.length ? rows.map((x) => {
    const s = byId.get(x.student_id);
    const ask = subConfirm === x.id;
    return h('tr', { 'data-id': x.id },
      td(s?.code ?? '—'), td(s?.nickname ?? ''), td(x.file_name), td(x.memo), td(formatSize(x.size_bytes), 'num'), td(formatDate(x.created_at)),
      h('td', {}, h('div', { class: 'acts' }, ...(ask
        ? [h('span', { text: '정말 지울까요? ' }), h('button', { type: 'button', class: 'btn s d', 'data-act': 'yes', text: '지우기' }), h('button', { type: 'button', class: 'btn s', 'data-act': 'no', text: '아니요' })]
        : [h('button', { type: 'button', class: 'btn s', 'data-act': 'get', text: '받기' }), h('button', { type: 'button', class: 'btn s d', 'data-act': 'del', text: '지우기' })]))));
  }) : [h('tr', {}, h('td', { colspan: 7, class: 'empty', text: '아직 제출한 파일이 없어요.' }))]));
}
function subErr(t) { $('subErr').textContent = t; $('subErr').hidden = !t; }
$('subClass').addEventListener('change', fillSubStudents);
$('subStudent').addEventListener('change', renderSubs);
$('subReload').addEventListener('click', loadSubmissions);
$('subRows').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-act]');
  if (!b) return;
  const id = b.closest('tr').dataset.id;
  const r = subRows.find((x) => x.id === id);
  if (!r) return;
  subErr('');
  if (b.dataset.act === 'del') { subConfirm = id; renderSubs(); $('subRows').querySelector(`tr[data-id="${CSS.escape(id)}"] [data-act=no]`)?.focus(); return; }
  if (b.dataset.act === 'no') { subConfirm = null; renderSubs(); return; }
  if (b.dataset.act === 'get') {
    const { data, error } = await sb.storage.from('submissions').createSignedUrl(r.path, 60, { download: r.file_name });
    if (error || !data?.signedUrl) { subErr('파일을 받지 못했어요. 잠시 뒤에 다시 해 보세요.'); return; }
    location.href = data.signedUrl;
    return;
  }
  if (b.dataset.act === 'yes') {
    b.disabled = true;
    const rm = await sb.storage.from('submissions').remove([r.path]);
    if (rm.error) { subErr('지우지 못했어요. 잠시 뒤에 다시 해 보세요.'); subConfirm = null; renderSubs(); return; }
    const del = await sb.from('submissions').delete().eq('id', r.id);
    subConfirm = null;
    if (del.error) subErr('지우지 못했어요. 잠시 뒤에 다시 해 보세요.');
    await loadSubmissions();
  }
});

// ====================================================== start
$('logoutBtn').addEventListener('click', async () => { await logout(); location.href = '/'; });
const me = await requireStudent();
if (me) { loaded.add('students'); loadStudents(); }
