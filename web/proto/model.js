// 시제품 가이드: 화면과 상관없는 자료와 순수 함수 (CDN 없이 node 테스트에서 불러 씀)

export const CHAPTERS = [
  { id: 'git', no: 1, title: '자료 찾기', ai: true },
  { id: 'parts', no: 2, title: '부품 고르기', ai: true },
  { id: 'solder', no: 3, title: '납땜하기', ai: false },
  { id: 'power', no: 4, title: '전원 안전', ai: false },
];

/** 중·고등만 true. 모르는 값(null 등)은 가장 안전한 초등 규칙을 따름. */
export const isOlder = (grade) => grade === 'middle' || grade === 'high';

// only: 'elem' = 초등만, 'older' = 중·고등만, 없으면 모두
const CHECKS = {
  git: [
    { id: 'git-readme', text: 'README에서 필요한 부품과 연결 방법(배선도·핀 번호)을 찾았어요' },
    { id: 'git-date', text: '마지막으로 고친 날짜와 Issues(질문 게시판)를 확인했어요' },
    { id: 'git-board', text: '내 보드 이름과 전압(3.3V·5V)이 자료와 같은지 확인했어요' },
    { id: 'git-license', text: 'LICENSE(라이선스)를 확인했어요' },
    { id: 'git-ref', text: '저장소 주소를 발명 노트 「참고 자료」에 적었어요' },
  ],
  parts: [
    { id: 'parts-two', text: '같은 일을 하는 후보 부품을 2개 이상 찾았어요' },
    { id: 'parts-sheet', text: '데이터시트에서 동작 전압과 소비 전류를 찾았어요' },
    { id: 'parts-table', text: '비교표를 채웠어요' },
    { id: 'parts-why', text: '고른 이유를 한 문장으로 쓰고 「구조와 원리」에 옮겼어요' },
  ],
  solder: [
    { id: 'sol-teacher', text: '강사님이 옆에 계세요 (납땜은 학원에서만 해요)', only: 'elem' },
    { id: 'sol-parent', text: '보호자에게 알렸고, 보호자가 집에 계세요', only: 'older' },
    { id: 'sol-glass', text: '보안경을 썼어요' },
    { id: 'sol-air', text: '창문을 열거나 연기 흡입기를 켰어요' },
    { id: 'sol-stand', text: '인두는 쓰지 않을 때 언제나 받침대에 꽂아요' },
    { id: 'sol-tube', text: '납땜 전에 수축 튜브를 전선에 먼저 끼웠어요' },
    { id: 'sol-end', text: '끝나면 인두 전원을 끄고, 식을 때까지 받침대에 두고, 손을 씻었어요' },
  ],
  power: [
    { id: 'pw-teacher', text: '처음 전원을 켤 때 강사님이 확인해 주셨어요', only: 'elem' },
    { id: 'pw-volt', text: '부품의 동작 전압과 전원의 전압이 맞아요' },
    { id: 'pw-polar', text: '+(빨강)와 −(검정)를 회로도와 한 줄씩 맞춰 봤어요' },
    { id: 'pw-short', text: '드러난 전선이 없고, +와 −가 바로 닿는 곳이 없어요' },
    { id: 'pw-switch', text: '바로 끌 수 있는 스위치(또는 뽑기 쉬운 연결)가 있어요' },
    { id: 'pw-watch', text: '켠 뒤 10초 동안 뜨거운 곳·냄새·연기가 없는지 지켜봤어요' },
  ],
};

export function checksFor(chId, grade) {
  const want = isOlder(grade) ? 'older' : 'elem';
  return (CHECKS[chId] || []).filter((c) => !c.only || c.only === want).map(({ id, text }) => ({ id, text }));
}

export function progress(state, grade) {
  const out = {};
  for (const c of CHAPTERS) {
    const list = checksFor(c.id, grade);
    out[c.id] = { done: list.filter((x) => state.checks[x.id] === true).length, total: list.length };
  }
  return out;
}

export const CMP_ROWS = [
  { id: 'volt', label: '동작 전압' },
  { id: 'amp', label: '소비 전류' },
  { id: 'sig', label: '신호 방식' },
  { id: 'size', label: '크기·무게' },
  { id: 'price', label: '값·구하기' },
  { id: 'lib', label: '예제·라이브러리' },
];
export const CELL_MAX = 60;
export const WHY_MAX = 200;
export const CANDS = 3;

const cut = (v, n) => (typeof v === 'string' ? [...v].slice(0, n).join('') : '');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const cells = (v) => Array.from({ length: CANDS }, (_, i) => cut(Array.isArray(v) ? v[i] : '', CELL_MAX));

export function emptyState() {
  return { checks: {}, cmp: { names: cells(null), rows: Object.fromEntries(CMP_ROWS.map((r) => [r.id, cells(null)])), why: '' } };
}

/** 저장소에서 읽은 어떤 값도 emptyState() 모양으로 (학생 손이 닿는 값이므로). */
export function normalize(raw) {
  const s = emptyState();
  if (!isObj(raw)) return s;
  if (isObj(raw.checks)) {
    for (const [k, v] of Object.entries(raw.checks)) if (v === true) s.checks[k] = true;
  }
  const c = isObj(raw.cmp) ? raw.cmp : {};
  s.cmp.names = cells(c.names);
  const rows = isObj(c.rows) ? c.rows : {};
  for (const r of CMP_ROWS) s.cmp.rows[r.id] = cells(rows[r.id]);
  s.cmp.why = cut(c.why, WHY_MAX);
  return s;
}

export const storeKey = (id) => `rm-proto-${id}`;

export function loadState(storage, id) {
  try {
    const t = storage.getItem(storeKey(id));
    return normalize(t ? JSON.parse(t) : null);
  } catch {
    return emptyState();
  }
}

export function saveState(storage, id, state) {
  try {
    storage.setItem(storeKey(id), JSON.stringify(normalize(state)));
    return true;
  } catch {
    return false;
  }
}

/** 비교표를 발명 노트에 붙여 넣을 글로. 이름 있는 후보만. */
export function cmpToText(cmp) {
  const idx = cmp.names.map((n, i) => (n.trim() ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return '';
  const lines = [`후보: ${idx.map((i) => cmp.names[i].trim()).join(' / ')}`];
  for (const r of CMP_ROWS) lines.push(`${r.label}: ${idx.map((i) => cmp.rows[r.id][i].trim() || '-').join(' / ')}`);
  if (cmp.why.trim()) lines.push(`고른 이유: ${cmp.why.trim()}`);
  return lines.join('\n');
}

export function askUrl(chId) {
  const c = CHAPTERS.find((x) => x.id === chId);
  return `/robot/?q=${encodeURIComponent(`[시제품 가이드 · ${c.no}장 ${c.title}] `)}`;
}
