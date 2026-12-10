// 강사 화면: 화면과 상관없는 순수 함수 (CDN 없이 node 테스트에서 불러 씀)
import { STEPS } from '../invent/model.js';

export const MAX_ROWS = 60;
export const KRW_PER_USD = 1400;
export const FEATURES = ['invent', 'robot_chat', 'robot_code'];
export const FEATURE_LABEL = { invent: '발명 노트', robot_chat: '로봇 질문', robot_code: '로봇 코드', moderation: '검사(내부)', summary: '요약(내부)' };
const CODE_RE = /^[A-Z0-9-]{3,20}$/;
const KST_MS = 9 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

const GRADE_WORDS = { 초등: 'elem', 중등: 'middle', 고등: 'high', elem: 'elem', middle: 'middle', high: 'high' };
export const GRADE_LABEL = { elem: '초등', middle: '중등', high: '고등' };
export const GRADE_BUTTONS = Object.freeze(['초4', '초5', '초6', '중1', '중2', '중3', '고1', '고2', '고3']);
const LEVEL_KEY = { 초: 'elem', 중: 'middle', 고: 'high' };
const LEVEL_MAX = { elem: 6, middle: 3, high: 3 };
/** 초등/중2/고1/중2학년/4학년(→초등)/elem … → 'elem'|'middle'|'high'|null */
export function parseGrade(s) {
  const t = String(s ?? '').replace(/\s+/g, '').toLowerCase();
  if (GRADE_WORDS[t]) return GRADE_WORDS[t];
  let m = t.match(/^([초중고])등?(?:(\d)학?년?)?$/);
  if (m) {
    const level = LEVEL_KEY[m[1]];
    if (m[2] === undefined) return level;
    const n = Number(m[2]);
    return n >= 1 && n <= LEVEL_MAX[level] ? level : null;
  }
  m = t.match(/^(\d)학년$/);
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 6 ? 'elem' : null;
  return null;
}

const HEADER_RE = /^(코드|code|학생\s*코드)$/i;

/** Pasted spreadsheet text → rows with per-row errors. Per line: tab, else comma, else whitespace. */
export function parseRows(text) {
  const rows = [];
  const seen = new Set();
  const lines = String(text ?? '').split(/\r?\n/).filter((l) => l.trim() !== '');
  lines.forEach((line, idx) => {
    const spaced = !line.includes('\t') && !line.includes(',');
    let cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) => c.trim());
    if (spaced) cells = line.trim().split(/\s+/);
    if (idx === 0 && HEADER_RE.test(cells[0])) return;
    const code = (cells[0] ?? '').toUpperCase();
    const nickname = cells[1] ?? '';
    let class_name = cells[2] ?? '';
    let grade = parseGrade(cells[3]);
    if (spaced && cells.length > 4) {
      class_name = cells.slice(2, -1).join(' ');
      grade = parseGrade(cells[cells.length - 1]);
    } else if (spaced && cells.length === 3 && parseGrade(cells[2])) {
      class_name = '';
      grade = parseGrade(cells[2]);
    }
    const errors = [];
    if (!CODE_RE.test(code)) errors.push('코드는 영문 대문자·숫자·-로 3~20자예요');
    else if (seen.has(code)) errors.push('같은 코드가 겹쳐요');
    seen.add(code);
    if ([...nickname].length > 30) errors.push('별명은 30자까지예요');
    if ([...class_name].length > 50) errors.push('반 이름은 50자까지예요');
    if (!grade) errors.push('학년군은 초등/중등/고등이어야 해요');
    rows.push({ line: idx + 1, payload: { code, nickname, class_name, grade_group: grade }, errors });
  });
  const tooMany = rows.length > MAX_ROWS;
  return { rows, tooMany, valid: rows.length > 0 && !tooMany && rows.every((r) => r.errors.length === 0) };
}

const CREATE_ERR = { exists: '이미 있는 코드예요', invalid: '입력이 올바르지 않아요', server: '서버 문제예요' };
export const createErrorText = (e) => CREATE_ERR[e] ?? '알 수 없는 문제예요';

/** create_students results → tab-separated text for pasting into a spreadsheet. */
export function pinsToTsv(results) {
  const lines = ['코드\tPIN'];
  for (const r of results) lines.push(`${r.code}\t${r.pin ?? `(만들지 못함: ${createErrorText(r.error)})`}`);
  return lines.join('\n');
}

export const formatUSD = (n) => {
  const v = Number(n) || 0;
  return `$${Math.abs(v) >= 0.01 || v === 0 ? v.toFixed(2) : v.toFixed(4)}`;
};
export const formatKRW = (usd, rate = KRW_PER_USD) => `약 ${Math.round((Number(usd) || 0) * rate).toLocaleString('en-US')}원`;

export function budgetState(cost, budget) {
  const c = Number(cost) || 0;
  const b = Number(budget) || 0;
  if (b <= 0) return { pct: 0, level: 'ok' };
  const raw = (c / b) * 100;
  return { pct: Math.min(100, Math.round(raw)), level: raw >= 100 ? 'over' : raw >= 80 ? 'warn' : 'ok' };
}

// ---- KST helpers (Asia/Seoul has no DST: fixed +9h)
const kstShift = (d) => new Date(new Date(d).getTime() + KST_MS);
export const kstDayStart = (now = new Date()) => {
  const t = kstShift(now).getTime();
  return new Date(t - (t % DAY_MS) - KST_MS);
};
export const kstMonthStart = (now = new Date()) => {
  const k = kstShift(now);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), 1) - KST_MS);
};
export const kstMonthOf = (d) => kstShift(d).toISOString().slice(0, 7);

/** messages (student_id, feature, role, blocked, created_at) → { studentId: {invent, robot_chat, robot_code} } for the KST day of `now`. */
export function todayUsage(messages, now = new Date()) {
  const start = kstDayStart(now).getTime();
  const end = start + DAY_MS;
  const out = {};
  for (const m of messages) {
    if (!m.student_id) continue;
    out[m.student_id] ??= { invent: 0, robot_chat: 0, robot_code: 0 };
    const t = new Date(m.created_at).getTime();
    if (m.role === 'user' && !m.blocked && FEATURES.includes(m.feature) && t >= start && t < end) out[m.student_id][m.feature]++;
  }
  return out;
}

/** Cost tables: this KST month by student / feature, and earlier months (messages + cost_archive). */
export function groupCosts(messages, archive, now = new Date()) {
  const thisMonth = kstMonthOf(now);
  const stu = new Map();
  const feat = new Map();
  const months = new Map();
  let total = 0;
  for (const m of messages) {
    const c = Number(m.cost_usd) || 0;
    const mo = kstMonthOf(m.created_at);
    if (mo === thisMonth) {
      total += c;
      const sid = m.student_id ?? null;
      stu.set(sid, (stu.get(sid) ?? 0) + c);
      feat.set(m.feature, (feat.get(m.feature) ?? 0) + c);
    } else {
      months.set(mo, (months.get(mo) ?? 0) + c);
    }
  }
  let archiveThisMonth = 0;
  for (const a of archive ?? []) {
    const c = Number(a.cost_usd) || 0;
    if (a.month === thisMonth) archiveThisMonth += c;
    else months.set(a.month, (months.get(a.month) ?? 0) + c);
  }
  const desc = (a, b) => b.cost - a.cost;
  return {
    thisMonth,
    total,
    archiveThisMonth,
    byStudent: [...stu].map(([id, cost]) => ({ id, cost })).sort(desc),
    byFeature: [...feat].map(([feature, cost]) => ({ feature, cost })).sort(desc),
    months: [...months].map(([month, cost]) => ({ month, cost })).sort((a, b) => (a.month < b.month ? 1 : -1)),
  };
}

const isNonNegInt = (s) => /^\d+$/.test(String(s ?? '').trim());

/** Three inputs → null (all blank = defaults), limits object, or { error }. */
export function parseLimitsInput(a, b, c) {
  const vals = [a, b, c].map((x) => String(x ?? '').trim());
  if (vals.every((v) => v === '')) return null;
  if (!vals.every(isNonNegInt)) return { error: '세 칸 모두 0 이상의 정수로 적거나, 모두 비워 기본값으로 해 주세요' };
  return { invent: Number(vals[0]), robot_chat: Number(vals[1]), robot_code: Number(vals[2]) };
}
export const limitsText = (l) => (l && typeof l === 'object' ? FEATURES.map((k) => l[k] ?? '-').join(' / ') : '기본값');

/** Settings form (all strings) → update_settings patch, or { error }. Mirrors the server's checks. */
export function settingsPatch(f) {
  const lim = parseLimitsInput(f.invent, f.robot_chat, f.robot_code);
  if (!lim || lim.error) return { error: '하루 한도 세 칸은 0 이상의 정수여야 해요' };
  if (!isNonNegInt(f.start) || !isNonNegInt(f.end)) return { error: '이용 시간은 정수(시)로 적어 주세요' };
  const start = Number(f.start);
  const end = Number(f.end);
  if (end > 24 || start >= end) return { error: '이용 시간은 시작이 끝보다 앞서야 하고 끝은 24 이하예요' };
  const budget = Number(String(f.budget ?? '').trim());
  if (String(f.budget ?? '').trim() === '' || !Number.isFinite(budget) || budget < 0) return { error: '월 예산은 0 이상의 숫자여야 해요' };
  if (!isNonNegInt(f.maxChars) || Number(f.maxChars) < 1000 || Number(f.maxChars) > 50000) return { error: '입력 글자 수 상한은 1,000~50,000이에요' };
  const haiku = String(f.haiku ?? '').trim();
  const sonnet = String(f.sonnet ?? '').trim();
  if (!haiku || !sonnet || haiku.length > 100 || sonnet.length > 100) return { error: '모델 ID를 두 칸 모두 적어 주세요 (100자 이하)' };
  return { daily_limits: lim, hours: { start, end }, monthly_budget_usd: budget, max_input_chars: Number(f.maxChars), models: { haiku, sonnet } };
}

/** Invention row → read-only view: title and per step { id, name, text, ai }. */
export function inventionView(row) {
  if (!row) return { title: '', steps: [] };
  const d = row.data && typeof row.data === 'object' ? row.data : {};
  const ai = row.ai && typeof row.ai === 'object' ? row.ai : {};
  const textOf = (id) => {
    if (id === 'info') return [d.title && `작품명: ${d.title}`, d.field && `분야: ${d.field}`, d.grade && `학년: ${d.grade}`].filter(Boolean).join('\n');
    if (id === 'search') {
      const prior = Array.isArray(d.prior) ? d.prior.map((p, i) => `${i + 1}. ${p?.name ?? ''} — ${p?.diff ?? ''}`) : [];
      return [d.kw && `검색어: ${d.kw}`, ...prior, d.verdict && `결론: ${d.verdict}`].filter(Boolean).join('\n');
    }
    return typeof d[id] === 'string' ? d[id] : '';
  };
  const steps = [];
  for (const s of STEPS) {
    const feedback = typeof ai[s.id] === 'string' ? ai[s.id] : '';
    if ((s.id === 'done' || s.id === 'sumDone') && !feedback) continue;
    steps.push({ id: s.id, name: s.name, text: textOf(s.id), ai: feedback });
  }
  return { title: row.title || d.title || '', steps };
}

export const FLAG_SELECT = 'id,direction,reason,reviewed,created_at,students(code),messages(content,feature,created_at)';

/** flags row (with embedded students/messages via flags.message_id) → what the 차단 기록 row shows. All plain text. */
export function flagView(f) {
  const m = f?.messages && typeof f.messages === 'object' && !Array.isArray(f.messages) ? f.messages : null;
  const content = typeof m?.content === 'string' ? m.content : '';
  return {
    code: f?.students?.code ?? '(삭제된 학생)',
    direction: f?.direction === 'input' ? '입력' : '답변',
    feature: m?.feature ? (FEATURE_LABEL[m.feature] ?? m.feature) : '-',
    content: content || '(내용 없음)',
    hasContent: !!content,
    reason: String(f?.reason ?? ''),
  };
}

export function errorText(status, body) {
  if (status === 403) return '강사 계정으로 로그인해 주세요';
  if (body && typeof body.message === 'string' && body.message) return body.message;
  return '잠시 문제가 생겼어요. 다시 해 보세요.';
}

export const PURGE_BATCH = 20;
/** purge_storage handles 20 students per call: a full batch means there may be more. */
export const purgeMore = (r) => !!r && Number(r.students) >= PURGE_BATCH;

/** Highest-numbered code's prefix + (number+1), keeping its digit width; RM27-01 when none end in digits. */
export function nextCode(codes) {
  let best = null;
  for (const c of codes ?? []) {
    const m = String(c).match(/^(.*?)(\d+)$/);
    if (m && (!best || Number(m[2]) > Number(best[2]))) best = m;
  }
  if (!best) return 'RM27-01';
  return best[1] + String(Number(best[2]) + 1).padStart(best[2].length, '0');
}

/** One-student form → per-field error text ({} when fine). */
export function validateStudent({ code, nickname, class_name, grade_group } = {}) {
  const errs = {};
  if (!CODE_RE.test(String(code ?? '').trim().toUpperCase())) errs.code = '코드는 영문 대문자·숫자·-로 3~20자예요';
  const nick = String(nickname ?? '').trim();
  if (!nick) errs.nickname = '별명을 적어 주세요';
  else if ([...nick].length > 30) errs.nickname = '별명은 30자까지예요';
  if ([...String(class_name ?? '').trim()].length > 50) errs.class_name = '반 이름은 50자까지예요';
  if (!grade_group) errs.grade = '학년을 골라 주세요';
  return errs;
}

/** KST calendar date YYYY-MM-DD. */
export const kstDateString = (now = new Date()) => kstShift(now).toISOString().slice(0, 10);
