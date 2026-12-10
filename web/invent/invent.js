import { modelLabel } from '../model_label.js';
import { sb, requireStudent, chatStream, aiBanner, logout } from '../app.js';
import {
  FIELDS, STEPS, WIN, LEARN, CRIT, SAMPLE, BLANK, AI_STEPS, esc, len, kws, freshState, stepIndex, formState, applyEdit,
  filled as filledIn, meterPct, privateKey, splitPrivate, savePayload, stateFromRow,
  createSaveQueue, figurePath, sumSheet, sheet, fileHtml, plain, md, fileName, remainingText,
} from './model.js';

const $ = (id) => document.getElementById(id);
const CONFLICT = '다른 기기에서 고친 내용이 있어요. 새로 불러올까요?';
const STOPPED = '저장 멈춤: 다른 기기에서 고친 내용이 있어요. 새로고침하면 불러와요';
const LOAD_STOPPED = '불러오지 못해 저장을 멈췄어요. 새로고침해 주세요';
const NOT_SAVED = '아직 저장되지 않았어요. 인터넷 연결을 확인하고 다시 해 보세요';
const ROW_COLS = 'id,title,data,ai,updated_at';

let student = null;
let id = null; // 지금 작품(inventions.id)
let st = freshState(SAMPLE);
let ai = {}; // inventions.ai (단계 id → 피드백 글), 서버가 기록
let streaming = null; // { stepId, forId, text }
let view = { stepId: '', label: '', text: '', err: '' }; // AI 패널에 보이는 것
let remaining; // 오늘 남은 invent 횟수
let privWarned = false;
const urlCache = new Map(); // storage path → { url, exp }

const cur = () => stepIndex(st);
const filled = (i) => filledIn(st, i);

// ---------- 저장 ----------
function status(t, stop = false) {
  const e = $('saved');
  e.textContent = t;
  e.classList.toggle('stop', stop);
}

function showConflict() {
  status(STOPPED, true);
  if (!$('dlgC').open) $('dlgC').showModal();
}

// 저장 줄 (lastAt = 마지막으로 받은 updated_at, null = 서버에 아직 없음)
const q = createSaveQueue({
  rpc: (args) => sb.rpc('save_invention', args),
  payload: (at) => savePayload(id, st, at),
  onSaving: () => status('저장 중…'),
  onSaved: (_at, stillDirty) => { if (!stillDirty) status('자동 저장됨'); },
  onConflict: showConflict,
  onError: () => status('저장하지 못했어요. 인터넷 연결을 확인해 주세요', true),
});

function readPrivate(rid) {
  try { return JSON.parse(localStorage.getItem(privateKey(rid)) || 'null') || {}; } catch { return {}; }
}

function writePrivate() {
  try {
    localStorage.setItem(privateKey(id), JSON.stringify(splitPrivate(st).priv));
  } catch {
    if (!privWarned) toast('이름·학교를 이 브라우저에 저장하지 못했어요');
    privWarned = true;
  }
}

// 고친 내용을 st 에 적용. 예시 작품을 보던 중이면 빈 새 노트(새 id)로 바꾼 뒤 이 고침만 적용함.
function edit(fn) {
  const r = applyEdit(st, fn);
  if (r.fresh) {
    id = crypto.randomUUID();
    ai = {};
  }
  st = r.st;
}

function save() {
  if (st.sample) return; // 예시 작품은 첫 입력 전까지 저장하지 않음
  writePrivate();
  if (!q.mark()) status(q.stopReason === 'conflict' ? STOPPED : LOAD_STOPPED, true);
}

// 지금 작품을 떠나도 되는지 (새 작품·나가기 전). 안 되면 안내하고 false.
async function canLeave() {
  if (await q.settle()) return true;
  if (q.stopReason === 'conflict') showConflict();
  else toast(NOT_SAVED);
  return false;
}

function useRow(row) {
  id = row.id;
  st = stateFromRow(row, readPrivate(row.id));
  ai = row.ai && typeof row.ai === 'object' ? { ...row.ai } : {};
  q.reset(row.updated_at);
}

function loadFailed() {
  id = crypto.randomUUID();
  st = freshState(SAMPLE);
  q.reset(null);
  q.stop('load');
  status('불러오지 못했어요. 새로고침해 주세요', true);
}

async function load() {
  const { data, error } = await sb.from('inventions').select(ROW_COLS)
    .eq('student_id', student.id).order('updated_at', { ascending: false }).limit(1);
  if (error) return loadFailed();
  if (data?.length) useRow(data[0]);
  else {
    id = crypto.randomUUID();
    st = freshState(SAMPLE);
    q.reset(null);
  }
}

async function reloadRow() {
  const { data, error } = await sb.from('inventions').select(ROW_COLS).eq('id', id).maybeSingle();
  if (error || !data) return toast('불러오지 못했어요. 잠시 뒤 다시 해 보세요');
  useRow(data);
  view = { stepId: '', label: '', text: '', err: '' };
  status('자동 저장됨');
  step();
  toast('새로 불러왔어요');
}

function startNew() {
  id = crypto.randomUUID();
  st = freshState(BLANK);
  ai = {};
  q.reset(null); // 남은 타이머도 지움
  view = { stepId: '', label: '', text: '', err: '' };
  status('자동 저장됨');
  step();
}

// ---------- 그림 (Storage figures) ----------
function cachedUrl(path) {
  const c = urlCache.get(path);
  return c && c.exp > Date.now() ? c.url : null;
}

async function signedUrl(path) {
  const hit = cachedUrl(path);
  if (hit) return hit;
  const { data, error } = await sb.storage.from('figures').createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60 * 1000 });
  return data.signedUrl;
}

function fillFigs(root) {
  for (const im of root.querySelectorAll('img[data-fig]')) {
    const key = im.dataset.fig;
    const path = st[key];
    if (!path) continue;
    const hit = cachedUrl(path);
    if (hit) { im.src = hit; continue; }
    signedUrl(path).then((u) => { if (u && st[key] === path) im.src = u; }).catch(() => {});
  }
}

function resize(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => {
      const im = new Image();
      im.onload = () => {
        const k = Math.min(1, 900 / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = im.width * k;
        c.height = im.height * k;
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        c.toBlob((b) => (b ? res(b) : rej(new Error('jpeg'))), 'image/jpeg', 0.82);
      };
      im.onerror = rej;
      im.src = r.result;
    };
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

const FIG_STOPPED = '저장이 멈춰 있어요. 먼저 새로 불러와 주세요';

async function attach(key, file) {
  if (q.stopReason) return toast(FIG_STOPPED);
  if (st.sample) edit(() => {}); // 예시 작품이면 먼저 빈 새 노트로 (그림 경로가 새 id 아래에 가도록)
  const forId = id;
  const blob = await resize(file);
  if (id !== forId) return; // 그새 새 작품으로 바뀜: 옛 작품 그림을 덮어쓰지 않음
  const path = figurePath(student.id, forId, key);
  const { error } = await sb.storage.from('figures').upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
  if (error) throw error;
  urlCache.delete(path);
  if (id !== forId) return;
  edit((s) => { s[key] = path; });
  save();
  step();
}

async function detach(key) {
  if (q.stopReason) return toast(FIG_STOPPED);
  const forId = id;
  const path = st[key];
  if (!path) return;
  const { error } = await sb.storage.from('figures').remove([path]);
  if (error) return toast('그림을 빼지 못했어요');
  urlCache.delete(path);
  if (id !== forId) return;
  edit((s) => { s[key] = ''; });
  save();
  step();
}

function blobToDataUrl(b) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(b);
  });
}

async function exportImgs(kind) {
  const out = {};
  for (const k of kind === 'sum' ? ['sImg'] : ['img']) {
    if (!st[k]) continue;
    try {
      const u = await signedUrl(st[k]);
      if (!u) throw new Error('url');
      const r = await fetch(u);
      if (!r.ok) throw new Error('fetch');
      out[k] = await blobToDataUrl(await r.blob());
    } catch {
      toast('그림을 파일에 넣지 못했어요');
    }
  }
  return out;
}

// ---------- 내려받기 ----------
function download(name, blob) {
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}

async function saveFile(kind, ext) {
  const mime = ext === 'doc' ? 'application/msword' : ext === 'md' ? 'text/markdown' : 'text/html';
  try {
    const text = ext === 'md' ? md(st, kind) : '﻿' + fileHtml(st, kind, await exportImgs(kind));
    download(fileName(st, kind, ext), new Blob([text], { type: mime }));
    toast('파일을 내려받았어요');
  } catch {
    toast('파일을 만들지 못했어요');
  }
}

// ---------- AI 피드백 ----------
function aiBox(s) {
  if (!AI_STEPS.includes(s.id)) return '';
  return `<div class="aibox"><button class="btn b" id="aiBtn" data-ai="${s.id}">AI 피드백 받기</button>
  <div class="aipanel" id="aiPanel" data-step="${s.id}" hidden><span class="ailabel" id="aiLabel"></span><p class="aitext" id="aiText"></p><p class="ai-model" id="aiModel" hidden></p><p class="aierr" id="aiErr" hidden></p></div>
  <p class="note" id="aiLeft"></p></div>`;
}

function paintAi() {
  const p = $('aiPanel');
  if (!p) return;
  const btn = $('aiBtn');
  btn.disabled = !!streaming;
  btn.textContent = streaming ? 'AI가 읽고 있어요…' : 'AI 피드백 받기';
  const mine = view.stepId === p.dataset.step;
  const text = mine ? view.text : '';
  const err = mine ? view.err : '';
  p.hidden = !(text || err);
  $('aiLabel').textContent = mine ? view.label : '';
  $('aiLabel').hidden = !text;
  $('aiText').textContent = text;
  const model = mine && text && !err && !streaming ? modelLabel(view.model) : '';
  $('aiModel').textContent = model;
  $('aiModel').hidden = !model;
  $('aiErr').textContent = err;
  $('aiErr').hidden = !err;
  $('aiLeft').textContent = remainingText(remaining);
}

async function askAi(sid) {
  if (streaming) return;
  const forId = id;
  streaming = { stepId: sid, forId, text: '' };
  view = { stepId: sid, label: 'AI 피드백', text: '', err: '' };
  paintAi();
  const fail = (msg) => {
    streaming = null;
    if (view.stepId === sid) view.err = msg;
    paintAi();
  };
  // 서버가 저장된 글을 읽으므로 먼저 저장을 끝냄. 그새 더 친 글이 있으면 다시 (최대 3번)
  for (let n = 0; n < 3; n += 1) {
    await q.flush();
    if (!q.dirty || q.stopReason) break;
  }
  if (id !== forId) return fail('새 작품으로 바뀌었어요. 다시 눌러 주세요.');
  if (q.stopReason === 'conflict') {
    showConflict();
    return fail(CONFLICT);
  }
  if (q.stopReason) return fail('저장이 멈춰 있어요. 새로고침해 주세요.');
  if (st.sample || !q.lastAt) return fail('먼저 내 글을 써 주세요. 저장된 글을 보고 피드백을 줘요.');
  if (q.dirty) return fail('저장하지 못했어요. 인터넷 연결을 확인하고 다시 해 보세요.');
  let r;
  try {
    r = await chatStream({ feature: 'invent', inventionId: forId, stepId: sid }, (t) => {
      streaming.text += t;
      if (view.stepId === sid) {
        view.text = streaming.text;
        const p = $('aiPanel');
        if (p && p.dataset.step === sid) {
          p.hidden = false;
          $('aiText').textContent = view.text;
        }
      }
    });
  } catch {
    r = { error: { message: '잠시 문제가 생겼어요. 다시 해 볼까요?' } };
  }
  const text = streaming.text;
  if (r.done) {
    if (id === forId) ai[sid] = text;
    if (view.stepId === sid && view.label === 'AI 피드백') view.model = r.done.model;
    const n = r.done.remaining?.invent;
    if (Number.isFinite(n)) remaining = n;
    streaming = null;
    paintAi();
  } else {
    fail(r.error?.message || '잠시 문제가 생겼어요. 다시 해 볼까요?');
  }
}

// ---------- 화면 ----------
function toast(t) {
  const e = $('toast');
  e.textContent = t;
  e.classList.add('show');
  setTimeout(() => e.classList.remove('show'), 2200);
}

function rail() {
  $('rail').innerHTML = STEPS.map((s, i) => `${!i || STEPS[i - 1].doc !== s.doc ? `<span class="grp">${s.doc === 'sum' ? '① 작품 요약서' : '② 작품 설명서'}</span>` : ''}<button data-i="${i}" class="${i === cur() ? 'on' : ''} ${filled(i) ? 'done' : ''}" aria-current="${i === cur() ? 'step' : 'false'}"><b>${filled(i) ? '✓' : i + 1}</b>${s.name}</button>`).join('');
  $('rail').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

function meter() {
  return '<div class="meter" id="m"><i><span id="mBar"></span></i><span id="mTxt"></span></div>';
}

function paintMeter(s) {
  const m = $('m');
  if (!m) return;
  const f = formState(st);
  const n = len(f[s.id]);
  m.classList.toggle('ok', n >= s.min);
  $('mBar').style.width = `${meterPct(f, s)}%`;
  $('mTxt').textContent = `${n}자${s.min ? ` / 권장 ${s.min}자 이상` : ''}`;
}

function learn(s) {
  const L = LEARN[s.id];
  return L ? `<div class="win"><h3>상위 수상작은 이렇게 썼어요</h3>${L.map((t) => `<p>${t}</p>`).join('')}</div>` : '';
}

const curState = () => st;

function body(s) {
  const st = formState(curState()); // 예시 작품이면 빈 칸 (예시는 미리보기에만)
  if (s.id === 'info') return `<label for="f-title">작품 이름</label><input id="f-title" data-k="title" value="${esc(st.title)}" placeholder="예: 물 줄 때를 알려 주는 화분 받침">
 <label for="f-field">출품 분야</label><select id="f-field" data-k="field"><option value="">고르세요</option>${FIELDS.map((f) => `<option ${f === st.field ? 'selected' : ''}>${f}</option>`).join('')}</select>
 <div class="row"><div><label for="f-school">학교</label><input id="f-school" data-k="school" value="${esc(st.school)}"></div><div><label for="f-grade">학년</label><input id="f-grade" data-k="grade" value="${esc(st.grade)}" placeholder="예: 5학년"></div></div>
 <div class="row"><div><label for="f-name">이름</label><input id="f-name" data-k="name" value="${esc(st.name)}"></div></div>
 <p class="note">이름과 학교는 이 기기에만 저장돼요. 다른 기기에서는 다시 적어 주세요. 지도 교사 칸은 출력한 뒤 손으로 적어요.</p>`;
  if (s.id === 'search') {
    const w = kws(st);
    const q = encodeURIComponent(w.join(' '));
    return `<label for="f-kw">검색할 낱말 (띄어쓰기로 나눠요)</label><input id="f-kw" data-k="kw" value="${esc(st.kw)}" placeholder="예: 화분 수분 알림">
  <div class="srch"><p>키프리스 검색식 <code id="kq">${esc(w.join('*') || '낱말을 먼저 적어요')}</code> <button class="btn" id="cpq">복사</button></p>
  <div class="nav start mt8"><a class="btn b" href="https://www.kipris.or.kr/" target="_blank" rel="noopener">키프리스 열기</a><a class="btn" href="https://patents.google.com/?q=${encodeURIComponent('(' + w.join(' ') + ')')}&country=KR" target="_blank" rel="noopener">구글 특허 검색</a><a class="btn" href="https://search.shopping.naver.com/search/all?query=${q}" target="_blank" rel="noopener">네이버 쇼핑 검색</a></div>
  <p class="note">키프리스에서는 낱말 사이에 * 를 넣으면 ‘모두 들어간 것’, + 를 넣으면 ‘하나라도 들어간 것’을 찾아요. 검색식을 복사해 키프리스 검색창에 붙여 넣으세요. 결과가 너무 많으면 낱말을 더하고, 없으면 비슷한 말(예: 수분 → 습도, 물기)로 바꿔 봐요.</p></div>
  <label>찾은 비슷한 발명·제품</label><div class="prior">${st.prior.map((p, j) => `<div class="pr"><div class="row"><div><label for="p-name-${j}">이름</label><input id="p-name-${j}" data-p="${j}" data-f="name" value="${esc(p.name)}" placeholder="특허 이름 또는 제품 이름"></div><div><label for="p-no-${j}">특허 번호 (있으면)</label><input id="p-no-${j}" data-p="${j}" data-f="no" value="${esc(p.no)}" placeholder="예: 10-1234567"></div></div><label for="p-diff-${j}">내 아이디어와 다른 점</label><textarea id="p-diff-${j}" data-p="${j}" data-f="diff" class="ta-s">${esc(p.diff)}</textarea><button class="btn" data-rm="${j}">이 줄 빼기</button></div>`).join('') || '<p class="note">아직 적은 것이 없어요.</p>'}</div>
  <button class="btn mt10" id="addP">+ 찾은 것 추가</button>
  <label for="f-verdict">조사 결과 정리</label><textarea id="f-verdict" data-k="verdict" class="ta-m" placeholder="비슷한 것은 있지만, 내 아이디어는 ○○이 달라요.">${esc(st.verdict)}</textarea>
  ${learn(s)}`;
  }
  if (s.id === 'sumDone') {
    const sum = STEPS.map((x, i) => ({ x, i, ok: filled(i) })).filter((m) => m.x.doc === 'sum' && m.x.id !== 'sumDone');
    return `<ul class="chk">${sum.map((m) => `<li class="${m.ok ? 'y' : 'n'}"><span>${m.ok ? '✓' : '!'}</span>${m.x.name}${m.ok ? '' : `<button data-go="${m.i}">채우러 가기</button>`}</li>`).join('')}</ul>
  <div class="nav start"><button class="btn b" data-dl="sum:doc">요약서 워드 파일(.doc)</button><button class="btn" data-dl="sum:html">요약서 인쇄용 파일(.html)</button><button class="btn" data-dl="sum:md">요약서 마크다운(.md)</button><button class="btn" data-cp="sum">요약서 글 복사</button></div>
  <p class="note">요약서에 쓴 동기와 선행 조사는 작품 설명서에서 ‘불러오기’로 이어 쓸 수 있어요.</p>`;
  }
  if (s.id === 'done') {
    const miss = STEPS.map((x, i) => ({ x, i, ok: filled(i) })).filter((m) => m.x.doc === 'exp' && m.x.id !== 'done');
    return `<ul class="chk">${miss.map((m) => `<li class="${m.ok ? 'y' : 'n'}"><span>${m.ok ? '✓' : '!'}</span>${m.x.name}${m.ok ? '' : `<button data-go="${m.i}">채우러 가기</button>`}</li>`).join('')}</ul>
  <h3 class="jua crit-h">심사 기준으로 스스로 점검해요</h3><p class="note crit-note">전국학생과학발명품경진대회는 서면 심사 30점, 면담 심사 70점이에요. 설명서에 쓴 내용을 면담에서 내 말로 설명할 수 있어야 해요.</p><ul class="chk">${CRIT.map((c) => { const ok = c[2].every((k) => len(st[k]) >= 40); return `<li class="${ok ? 'y' : 'n'}"><span>${ok ? '✓' : '!'}</span><div><b>${c[0]}</b><br><small>${c[1]}</small></div></li>`; }).join('')}</ul>
  <div class="nav start"><button class="btn b" data-dl="exp:doc">설명서 워드 파일(.doc)</button><button class="btn" data-dl="exp:html">설명서 인쇄용 파일(.html)</button><button class="btn" data-dl="exp:md">설명서 마크다운(.md)</button><button class="btn" data-cp="exp">설명서 글 복사</button></div>
  <p class="note">인쇄용 파일을 열고 Ctrl+P(맥은 ⌘+P)를 누르면 종이로 뽑거나 PDF로 저장할 수 있어요. 워드 파일은 한글(HWP) 프로그램에서도 열려요.</p>
  <details class="ex"><summary>참고한 최근 상위 수상작 (2024~2026)</summary><ul class="wins">${WIN.map((w) => `<li><b>${w.t}</b><br><small>${w.y} ${w.c} ${w.a} · ${w.g} · <a href="${w.u}" target="_blank" rel="noopener">기사</a></small></li>`).join('')}</ul></details>`;
  }
  return `<label for="f-${s.id}">${s.name}</label><textarea id="f-${s.id}" data-k="${s.id}" placeholder="여기에 써요">${esc(st[s.id])}</textarea>${meter()}
 ${s.img ? `<div class="drop"><label class="btn imglbl" for="f-img">그림·사진 붙이기</label><input type="file" id="f-img" data-ik="${s.img}" accept="image/*" hidden>${st[s.img] ? `<img data-fig="${s.img}" alt="붙인 그림"><button class="btn" id="rmImg" data-ik="${s.img}">그림 빼기</button>` : `<span class="note m0">${s.imgHint}</span>`}</div>` : ''}
 ${s.pull ? `<button class="btn mt10" data-pull="${s.id}">요약서에서 불러오기</button>` : ''}
 ${learn(s)}<details class="ex"><summary>예시 문장 보기</summary><p>${esc(s.ex).replace(/\n/g, '<br>')}</p></details>`;
}

function step() {
  const i = cur();
  const s = STEPS[i];
  if (view.stepId !== s.id) {
    if (streaming?.stepId === s.id && streaming.forId === id) view = { stepId: s.id, label: 'AI 피드백', text: streaming.text, err: '' };
    else view = ai[s.id] ? { stepId: s.id, label: '지난 피드백', text: ai[s.id], err: '' } : { stepId: '', label: '', text: '', err: '' };
  }
  $('step').innerHTML = `<h2>${s.title}</h2><p class="q">${s.q}</p>${s.id === 'info' ? learn(s) : ''}${s.tips ? `<ul class="tips">${s.tips.map((t) => `<li>${t}</li>`).join('')}</ul>` : ''}${body(s)}${aiBox(s)}
 <div class="nav">${i > 0 ? `<button class="btn" data-go="${i - 1}">← ${STEPS[i - 1].name}</button>` : '<span></span>'}${i < STEPS.length - 1 ? `<button class="btn b" data-go="${i + 1}">${STEPS[i + 1].name} →</button>` : ''}</div>`;
  if (s.min !== undefined) paintMeter(s);
  fillFigs($('step'));
  paintAi();
  rail();
  paper();
}

function paper() {
  const c = STEPS[cur()];
  $('pvT').textContent = c.doc === 'sum' ? '작품 요약서 미리보기' : '작품 설명서 미리보기';
  $('paper').innerHTML = c.doc === 'sum' ? sumSheet(st, { cur: c.id }) : sheet(st, { cur: c.id });
  fillFigs($('paper'));
  $('paper').querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  $('sampleNote').hidden = !st.sample;
}

function go(i) {
  st.at = STEPS[+i].id;
  save();
  step();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- 이벤트 ----------
document.addEventListener('click', async (e) => {
  if (!id) return; // 아직 불러오는 중
  const g = e.target.closest('[data-go],[data-i]');
  if (g) return go(g.dataset.go ?? g.dataset.i);
  const tid = e.target.id;
  if (tid === 'newBtn') $('dlg').showModal();
  if (tid === 'dlgNo') $('dlg').close();
  if (tid === 'dlgYes') {
    $('dlg').close();
    if (!(await canLeave())) return; // 옛 작품을 다 저장한 뒤에만 (서버에 남음)
    startNew();
    toast('새 발명 노트를 펼쳤어요');
  }
  if (tid === 'dlgCNo') $('dlgC').close();
  if (tid === 'dlgCYes') {
    $('dlgC').close();
    await reloadRow();
  }
  if (tid === 'logoutBtn') {
    if (!(await canLeave())) return; // 저장 안 된 글이 있으면 로그아웃하지 않음
    await logout();
    location.href = '/';
    return;
  }
  if (tid === 'goExport') go(STEPS[cur()].doc === 'sum' ? STEPS.findIndex((x) => x.id === 'sumDone') : STEPS.length - 1);
  if (tid === 'rmImg') return detach(e.target.dataset.ik);
  if (tid === 'addP') { edit((s) => s.prior.push({ no: '', name: '', diff: '' })); save(); step(); }
  if (tid === 'cpq') navigator.clipboard.writeText(kws(formState(st)).join('*')).then(() => toast('검색식을 복사했어요')).catch(() => toast('복사하지 못했어요'));
  if (tid === 'peek') {
    const s = $('side');
    s.classList.toggle('hide');
    e.target.textContent = s.classList.contains('hide') ? '미리보기 보기' : '숨기기';
  }
  const t = e.target.closest('[data-rm],[data-dl],[data-pull],[data-cp],[data-ai]');
  if (!t) return;
  if (t.dataset.ai) return askAi(t.dataset.ai);
  if (t.dataset.rm) { edit((s) => s.prior.splice(+t.dataset.rm, 1)); save(); step(); }
  if (t.dataset.dl) { const [k, x] = t.dataset.dl.split(':'); saveFile(k, x); }
  if (t.dataset.pull) {
    const k = t.dataset.pull;
    const src = formState(st); // 예시 작품의 글은 불러오지 않음
    const add = k === 'motive' ? src.sMotive : [src.verdict, ...src.prior.filter((p) => p.name).map((p) => `${p.name}: ${p.diff}`)].filter(Boolean).join('\n');
    if (!add) return toast('요약서에 아직 쓴 내용이 없어요');
    edit((s) => { s[k] = (s[k] ? s[k] + '\n' : '') + add; });
    save();
    step();
    toast('요약서 내용을 불러왔어요. 더 자세히 고쳐 써요');
  }
  if (t.dataset.cp) navigator.clipboard.writeText(plain(st, t.dataset.cp)).then(() => toast('글을 복사했어요. 원하는 곳에 붙여 넣으세요')).catch(() => toast('복사하지 못했어요'));
});

document.addEventListener('input', (e) => {
  if (!id) return;
  const pj = e.target.dataset?.p;
  if (pj !== undefined) {
    const v = e.target.value;
    edit((s) => { if (s.prior[+pj]) s.prior[+pj][e.target.dataset.f] = v; });
    save(); paper(); rail();
    return;
  }
  const k = e.target.dataset?.k;
  if (!k) return;
  const v = e.target.value;
  edit((s) => { s[k] = v; });
  if (k === 'kw') {
    const q = $('kq');
    if (q) q.textContent = kws(st).join('*') || '낱말을 먼저 적어요';
    save(); paper();
    return;
  }
  save(); paper(); rail();
  const s = STEPS[cur()];
  if (s.min !== undefined) paintMeter(s);
});

document.addEventListener('change', async (e) => {
  if (!id) return;
  if (e.target.id === 'f-img' && e.target.files[0]) {
    try {
      await attach(e.target.dataset.ik, e.target.files[0]);
    } catch {
      toast('그림을 올리지 못했어요');
    }
  } else if (e.target.dataset?.k && e.target.tagName === 'SELECT') {
    const k = e.target.dataset.k;
    const v = e.target.value;
    edit((s) => { s[k] = v; });
    save(); paper(); rail();
  }
});

// 창을 닫거나 숨길 때 남은 저장을 마저 보냄
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') q.flush().catch(() => {});
});
// 저장 대기·실패, 또는 충돌로 멈춘 뒤 고친 글이 있으면 떠나기 전에 묻기
window.addEventListener('beforeunload', (e) => {
  if (q.unsaved) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------- 시작 ----------
(async () => {
  student = await requireStudent();
  aiBanner(document.body);
  try {
    await load();
  } catch {
    loadFailed();
  }
  step();
})();
