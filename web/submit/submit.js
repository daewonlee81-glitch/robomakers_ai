import { sb, requireStudent, logout } from '../app.js';
import { E_CONSENT, E_COUNT, MAX_FILES, BAD_NAME, checkFile, extOf, formatDate, formatSize, uuid4 } from './model.js';

const $ = (id) => document.getElementById(id);
let me = null;
let rows = [];
let busy = false;
let confirmId = null;

function setErr(msg) { $('err').textContent = msg; }

function btn(label, act, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = ('btn ' + cls).trim();
  b.dataset.act = act;
  b.textContent = label;
  return b;
}

function render() {
  const ul = $('list');
  ul.replaceChildren();
  $('count').textContent = rows.length ? `(${rows.length}/${MAX_FILES})` : '';
  $('empty').hidden = rows.length > 0;
  for (const r of rows) {
    const li = document.createElement('li');
    const info = document.createElement('div');
    info.className = 'info';
    const nm = document.createElement('div');
    nm.className = 'nm';
    nm.textContent = r.file_name;
    info.append(nm);
    if (r.memo) {
      const m = document.createElement('div');
      m.className = 'memo';
      m.textContent = r.memo;
      info.append(m);
    }
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${formatSize(r.size_bytes)} · ${formatDate(r.created_at)}`;
    info.append(meta);
    const btns = document.createElement('div');
    btns.className = 'btns';
    if (confirmId === r.id) {
      const sure = document.createElement('div');
      sure.className = 'sure';
      sure.textContent = '정말 지울까요? 되살릴 수 없어요';
      btns.append(btn('지우기', 'yes', 'danger'), btn('취소', 'no'));
      li.append(info, sure, btns);
    } else {
      btns.append(btn('받기', 'get'), btn('지우기', 'del'));
      li.append(info, btns);
    }
    li.dataset.id = r.id;
    ul.append(li);
  }
}

async function load() {
  const { data, error } = await sb.from('submissions').select('id, path, file_name, ext, size_bytes, memo, created_at')
    .order('created_at', { ascending: false });
  if (error) { $('listErr').textContent = '목록을 불러오지 못했어요. 잠시 뒤에 다시 해 주세요'; return false; }
  rows = data ?? [];
  render();
  return true;
}

function lock(on) {
  busy = on;
  $('uploadBtn').disabled = on || !me.consent_on;
  $('uploadBtn').textContent = on ? '올리는 중…' : '올리기';
}

async function upload(ev) {
  ev.preventDefault();
  if (busy || !me.consent_on) return;
  const file = $('file').files[0];
  if (!file) { setErr('올릴 파일을 먼저 골라 주세요'); return; }
  const bad = checkFile(file, rows.length);
  if (bad) { setErr(bad); return; }
  setErr('');
  lock(true);
  const ext = extOf(file.name);
  let path = '';
  let uploaded = false;
  let inserted = false;
  try {
    path = `${me.id}/${uuid4()}.${ext}`;
    const up = await sb.storage.from('submissions').upload(path, file, { upsert: false, contentType: file.type || 'application/octet-stream' });
    if (up.error) throw up.error;
    uploaded = true;
    const ins = await sb.from('submissions').insert({
      student_id: me.id, path, file_name: file.name, ext, size_bytes: file.size, memo: $('memo').value.trim().slice(0, 100),
    });
    if (ins.error) throw ins.error;
    inserted = true;
  } catch (e) {
    let leftover = false;
    if (uploaded) {
      try { leftover = !!(await sb.storage.from('submissions').remove([path])).error; } catch { leftover = true; }
    }
    const msg = String(e?.message ?? '');
    let shown;
    if (msg === 'too_many') shown = E_COUNT;
    else if (e?.code === '23514') shown = BAD_NAME;
    else shown = '올리지 못했어요. 잠시 뒤에 다시 해 주세요';
    setErr(leftover ? `${shown} (정리하지 못한 파일이 있어요. 강사님께 말씀해 주세요)` : shown);
  }
  if (inserted) {
    $('file').value = '';
    $('memo').value = '';
    let ok = false;
    try { ok = await load(); } catch { ok = false; }
    if (!ok) { $('listErr').textContent = ''; setErr('올렸어요. 목록을 새로 고치지 못했어요'); }
  }
  lock(false);
}

async function onList(ev) {
  const b = ev.target.closest('button[data-act]');
  if (!b) return;
  const id = b.closest('li').dataset.id;
  const r = rows.find((x) => x.id === id);
  if (!r) return;
  const act = b.dataset.act;
  $('listErr').textContent = '';
  if (act === 'del') { confirmId = id; render(); $('list').querySelector(`li[data-id="${CSS.escape(id)}"] [data-act=no]`)?.focus(); return; }
  if (act === 'no') { confirmId = null; render(); return; }
  if (act === 'get') {
    const { data, error } = await sb.storage.from('submissions').createSignedUrl(r.path, 60, { download: r.file_name });
    if (error || !data?.signedUrl) { $('listErr').textContent = '파일을 받지 못했어요. 잠시 뒤에 다시 해 주세요'; return; }
    location.href = data.signedUrl;
    return;
  }
  if (act === 'yes') {
    b.disabled = true;
    const rm = await sb.storage.from('submissions').remove([r.path]);
    if (rm.error) { $('listErr').textContent = '지우지 못했어요. 잠시 뒤에 다시 해 주세요'; confirmId = null; render(); return; }
    const del = await sb.from('submissions').delete().eq('id', r.id);
    confirmId = null;
    if (del.error) $('listErr').textContent = '지우지 못했어요. 잠시 뒤에 다시 해 주세요';
    await load();
  }
}

(async () => {
  me = await requireStudent();
  $('back').href = me.grade_group === 'elem' ? '/invent/' : '/';
  $('logoutBtn').addEventListener('click', async () => { await logout(); location.href = '/'; });
  if (!me.consent_on) {
    $('consent').textContent = E_CONSENT;
    $('consent').hidden = false;
    $('file').disabled = true;
    $('memo').disabled = true;
    $('uploadBtn').disabled = true;
  }
  $('form').addEventListener('submit', upload);
  $('list').addEventListener('click', onList);
  await load();
})();
