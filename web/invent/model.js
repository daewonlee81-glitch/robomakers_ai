// 발명 노트: 화면과 상관없는 자료와 순수 함수 (CDN 없이 node 테스트에서 불러 씀)

export const FIELDS = ['생활과학', '전기·전자', '기계·로봇', '환경·에너지', '안전·건강', '교육·놀이', '기타'];

export const STEPS = [
  { id: 'info', doc: 'sum', name: '작품 정보', title: '내 발명품에 이름을 붙여요', q: '작품 요약서부터 시작해요. 작품 이름과 나의 정보를 적어요. 이름만 들어도 무엇인지 알 수 있으면 좋아요.' },
  { id: 'sMotive', doc: 'sum', name: '동기 요약', title: '왜 만들고 싶었나요? 짧게!', q: '요약서에는 동기를 2~3문장으로 짧게 써요. 자세한 이야기는 뒤의 작품 설명서에서 써요.', tips: ['언제, 무엇이 불편했나요?', '누가 힘들어하나요?'], min: 60, ex: '가족 여행을 다녀왔더니 물을 주지 못한 화분이 말라 있었다. 바쁜 가족도 물 줄 때를 놓치지 않도록 흙이 마르면 스스로 알려 주는 화분 받침을 생각했다.' },
  { id: 'idea', doc: 'sum', name: '아이디어', title: '내 아이디어를 한눈에 보여 줘요', q: '무엇을, 어떤 방법으로 만들어, 어떤 문제를 해결하는지 3~5문장으로 써요. 손으로 그린 구상도를 붙이면 심사위원이 바로 이해해요.', tips: ['무엇을 만드나요?', '어떻게 움직이나요?', '무엇이 좋아지나요?'], min: 100, img: 'sImg', imgHint: '손으로 그린 구상도(스케치) 사진', ex: '화분 받침에 끼우는 고리 모양 모듈이다. 흙에 꽂은 두 금속 막대로 흙의 물기를 재고, 흙이 마르면 LED와 부저로 알려 준다. 어떤 화분에도 끼울 수 있고, 밤에는 소리 없이 불빛으로만 알려 준다.' },
  { id: 'search', doc: 'sum', name: '선행 조사', title: '내 아이디어, 이미 있을까요?', q: '키프리스(특허 정보 검색)와 쇼핑 검색으로 비슷한 발명과 제품을 찾아요. 찾은 것을 적고, 내 아이디어와 무엇이 다른지 정리해요.' },
  { id: 'sumDone', doc: 'sum', name: '요약서 완성', title: '작품 요약서 완성!', q: '빠진 곳이 없는지 확인하고 요약서를 저장해요. 그다음 작품 설명서로 넘어가요.' },
  { id: 'motive', doc: 'exp', name: '동기', title: '어떤 불편함에서 시작했나요?', q: '언제, 어디서, 누가 어떤 점을 불편해했는지 이야기처럼 써 보세요.', tips: ['언제 처음 느꼈나요?', '나·가족의 실제 경험', '더 힘든 사람은 누구일까요?'], min: 150, pull: true, ex: '우리 집에는 화분이 많은데 가족 모두 바빠서 물 주는 날을 자주 잊어버립니다. 지난 여름방학에 가족 여행을 다녀왔더니 아끼던 바질 화분이 말라 있었습니다. 흙이 마르면 스스로 알려 주는 화분이 있으면 좋겠다고 생각해서 이 발명을 시작하게 되었습니다.' },
  { id: 'purpose', doc: 'exp', name: '목적', title: '무엇을 해결하고 싶나요?', q: '내 발명품이 이루고 싶은 목표를 한두 가지로 정리해요.', tips: ['○○을 쉽게 하기', '○○을 안전하게 하기', '○○을 아끼기'], min: 80, ex: '첫째, 흙의 물기를 자동으로 재어 물 줄 때를 소리와 불빛으로 알려 준다. 둘째, 물을 너무 많이 주거나 적게 주는 일을 막아 식물을 건강하게 키운다.' },
  { id: 'origin', doc: 'exp', name: '독창성', title: '비슷한 것과 무엇이 다른가요?', q: '인터넷이나 가게에서 비슷한 제품을 찾아보고, 내 발명만의 새로운 점을 써요.', tips: ['비슷한 제품 이름', '그 제품의 아쉬운 점', '나만의 새로운 점'], min: 120, pull: true, ex: '시중의 자동 급수 화분은 물통이 커서 자리를 많이 차지하고 값이 비쌉니다. 수분 측정기는 직접 꽂아서 눈으로 확인해야 합니다. 내 작품은 화분 받침에 끼우는 작은 모듈로, 아무 화분에나 쓸 수 있고 물이 부족하면 스스로 알려 준다는 점이 다릅니다.' },
  { id: 'content', doc: 'exp', name: '구조와 원리', title: '어떻게 생겼고, 어떻게 움직이나요?', q: '부분별 이름과 하는 일을 쓰고, 작동하는 순서를 설명해요. 그림이나 사진을 붙이면 더 좋아요.', tips: ['부분 이름 ①②③', '작동 순서와 조건(각도·시간 등)', '과학 원리 이름'], min: 200, img: 'img', imgHint: '구조를 그린 그림이나 작품 사진', ex: '① 수분 센서: 흙에 꽂힌 두 개의 금속 막대 사이로 전기가 얼마나 잘 흐르는지 잽니다. 흙이 젖어 있으면 전기가 잘 흐르고, 마르면 잘 흐르지 않습니다.\n② 제어 보드: 센서 값이 기준보다 낮아지면 흙이 말랐다고 판단합니다.\n③ 알림부: 빨간 LED가 깜빡이고 부저가 짧게 울립니다.\n④ 받침 모듈: 3D 프린터로 만든 고리 모양 받침에 부품을 넣어 어떤 화분에도 끼울 수 있습니다.\n원리: 물에 녹은 이온이 전기를 통하게 하는 성질(전기 전도도)을 이용했습니다.' },
  { id: 'process', doc: 'exp', name: '제작 과정', title: '어떻게 만들고, 무엇을 고쳤나요?', q: '아이디어 스케치부터 완성까지 한 일을 순서대로 적어요. 1차, 2차 시도에서 생긴 문제와 고친 방법이 가장 중요해요.', tips: ['1차 시도와 문제', '2차 시도와 문제', '최종 해결 방법'], min: 150, ex: '1. 아이디어 노트에 화분 받침 모양을 스케치하고, 마른 흙과 젖은 흙에서 센서 값을 10번씩 재어 기준값을 정했다.\n2. 1차 시도: 부저만 달았더니 밤에도 울려 가족이 잠을 깼다. → 빛 센서를 더해 어두울 때는 LED만 켜지게 고쳤다.\n3. 2차 시도: 쇠못으로 센서를 만들었더니 2주 만에 녹이 슬어 값이 틀어졌다. → 녹슬지 않는 스테인리스 막대로 바꿨다.\n4. 최종: 받침을 3D 프린터로 세 번 고쳐 뽑아 지름이 다른 화분에도 맞게 했다.' },
  { id: 'effect', doc: 'exp', name: '기대 효과', title: '누구에게 어떤 도움이 될까요?', q: '내 발명품을 쓰면 좋아지는 점과 더 발전시킬 수 있는 점을 써요.', tips: ['도움 받는 사람', '값싸게·쉽게 만들 수 있는 점', '다른 곳에도 쓰기', '앞으로 고칠 점'], min: 100, ex: '식물을 처음 키우는 친구나 바쁜 가족도 물 줄 때를 놓치지 않아 식물을 오래 건강하게 키울 수 있다. 학교 교실 화분 관리에도 쓸 수 있다. 앞으로는 스마트폰으로 알림을 보내는 기능을 더하고 싶다.' },
  { id: 'refs', doc: 'exp', name: '참고 자료', title: '무엇을 참고했나요?', q: '읽은 책, 찾아본 누리집, 도움 받은 사람을 적어요. 없으면 비워 두어도 돼요.', tips: ['책 이름', '누리집 주소', '도움 주신 분'], min: 0, ex: '과학 교과서 6학년 1학기 「전기의 이용」\n로보메이커스 메이커 수업 자료 「센서와 마이크로비트」' },
  { id: 'done', doc: 'exp', name: '설명서 완성', title: '다 썼어요! 확인하고 내보내요', q: '빠진 곳이 없는지 확인하고 파일로 저장해요.' },
];

export const WIN = [
  { y: '2024', c: '전국학생과학발명품경진대회 제45회', a: '대통령상', t: '뱃살 잡아 백 살까지! 기름 잡는 국자', g: '중3', u: 'https://www.mt.co.kr/tech/2024/09/03/2024090310243231687' },
  { y: '2024', c: '전국학생과학발명품경진대회 제45회', a: '국무총리상', t: '삑! 카드를 한 장만 대 주세요 (접는 교통카드)', g: '고2', u: 'https://www.mt.co.kr/tech/2024/09/03/2024090310243231687' },
  { y: '2025', c: '전국학생과학발명품경진대회 제46회', a: '대통령상', t: '지진 발생 시 자동 탈출 가능한 이중문', g: '고3', u: 'https://www.korea.kr/briefing/policyBriefingView.do?newsId=156721779' },
  { y: '2025', c: '전국학생과학발명품경진대회 제46회', a: '국무총리상', t: '첫 장이 말끔히 뽑히는 휴지 갑', g: '중1', u: 'https://www.korea.kr/briefing/policyBriefingView.do?newsId=156721779' },
  { y: '2026', c: '전국학생과학발명품경진대회 제47회', a: '대통령상', t: '의도를 읽은 문고리, 발을 잊은 도어 핸들', g: '초5', u: 'https://www.wikitree.co.kr/articles/1155620' },
  { y: '2026', c: '대한민국학생발명전시회 제39회', a: '대통령상', t: '초기화재 대피 호흡 그립톡', g: '초5', u: 'https://www.hankyung.com/article/2026072939021' },
];

export const LEARN = {
  info: ['작품명은 ‘재미있는 한마디 + 무엇인지’로 지어요. 예: “뱃살 잡아 백 살까지! 기름 잡는 국자”(2024 대통령상), “삑! 카드를 한 장만 대 주세요”(2024 국무총리상).', '또는 기능을 그대로 보여 주는 이름도 좋아요. 예: “첫 장이 말끔히 뽑히는 휴지 갑”(2025 국무총리상).'],
  motive: ['수상작의 동기는 대부분 나와 가족의 실제 경험에서 시작해요. 아빠가 기름진 국물을 좋아해서 걱정된 마음(2024 대통령상), 택배 상자를 들고 문을 잡기 힘들었던 경험(2026 대통령상).', '내 경험을 더 많은 사람의 문제로 넓혀요. “할머니, 휠체어를 탄 분들은 더 힘들겠다”(2026 대통령상), 실제 화재 뉴스와 소방서 체험학습에서 들은 이야기(2026 학생발명전시회 대통령상).'],
  purpose: ['목적은 짧고 분명하게, 누구를 위해 무엇을 해결하는지 적어요. 예: 지진으로 문이 뒤틀려도 탈출로를 자동으로 확보한다(2025 대통령상).'],
  origin: ['비슷한 제품의 아쉬운 점을 먼저 쓰고, 내 발명이 그것을 어떻게 고쳤는지 써요. 예: 지갑 속 교통카드가 여러 장 함께 찍히는 문제를 카드를 접으면 꺼지게 해서 해결(2024 국무총리상).', '평소 쓰는 물건에 새 기능을 더한 것도 큰 독창성이에요. 예: 늘 들고 다니는 그립톡에 유독가스 필터를 넣음(2026 학생발명전시회 대통령상).'],
  content: ['상위 수상작은 쓰인 과학 원리의 이름을 정확히 밝혀요. 쐐기·마찰력·지렛대(2025 대통령상), 밀도 차이(2024 대통령상), 패러데이·렌츠 법칙(2024 국무총리상), 랙과 피니언 기어(2026 대통령상).', '작동 조건을 숫자로 설명하면 좋아요. 예: 손잡이를 약 45도까지 돌리면 문만 열리고, 약 70도 넘게 돌리면 아래쪽 고정대가 내려와 문을 잡아 준다(2026 대통령상).'],
  process: ['심사는 결과보다 탐구 과정을 중요하게 봐요. 휴지 갑 수상작은 1차 테이프, 2차 골판지로 시도했다가 생긴 문제를 적고, 마지막에 종이죽으로 해결한 과정을 보여 줬어요(2025 국무총리상).', '실패한 시도마다 “무엇을 해 봤고, 무슨 문제가 생겼고, 어떻게 고쳤는지”를 함께 적어요.'],
  effect: ['실용성과 경제성을 꼭 써요. 전기나 센서 없이 움직여 값이 싸다(2026 대통령상), 친환경 재료라 분리배출이 쉽고 대량 생산에 좋다(2025 국무총리상).', '다른 곳에도 쓸 수 있다는 점도 강점이에요. 예: 휴지 갑 원리를 키친타월에도 적용(2025 국무총리상), 방화문 종류에 맞춘 두 가지 형태(2025 대통령상).'],
  sMotive: ['요약서의 동기는 짧아도 실제 경험이 보여야 해요. 예: 택배 상자를 두 손으로 들고 문을 잡기 힘들었다(2026 대통령상).'],
  idea: ['수상작 이름처럼 핵심이 한 번에 보이게 써요. 예: 손잡이를 많이 돌리면 아래쪽 고정대가 내려와 문을 잡아 주는 문고리(2026 대통령상).'],
  search: ['비슷한 것이 있어도 괜찮아요. 수상작도 이미 있는 물건(국자, 휴지 갑, 그립톡)의 아쉬운 점을 고쳤어요. 중요한 건 “무엇이 다른가”예요.', '이미 똑같은 것이 있으면 아이디어를 바꾸거나 기능을 더해요. 학교 대회 전에 확인하면 시간을 아낄 수 있어요.'],
  refs: ['찾아본 특허·제품 검색 결과(키프리스 등), 교과서 단원, 도움 받은 수업을 적으면 탐구 과정을 보여 줄 수 있어요.'],
};

export const CRIT = [
  ['창작 과정의 노력', '동기와 제작 과정(시행착오)이 내 경험으로 쓰였나요?', ['motive', 'process']],
  ['창의성과 탐구성', '비슷한 제품과 다른 점, 과학 원리 이름을 밝혔나요?', ['origin', 'content']],
  ['작품 완성도', '구조와 작동 순서를 그림과 함께 설명했나요?', ['content']],
  ['실용성과 경제성', '누구에게 도움이 되고 값싸게 만들 수 있나요?', ['effect']],
];

export const SEC = [['motive', '1. 작품의 동기'], ['purpose', '2. 작품의 목적'], ['origin', '3. 선행 조사 및 독창성'], ['content', '4. 작품의 구조와 원리'], ['process', '5. 제작 과정'], ['effect', '6. 기대 효과 및 활용 방안'], ['refs', '7. 참고 자료']];

// AI 피드백 버튼이 있는 단계 (info, refs 제외)
export const AI_STEPS = ['sMotive', 'idea', 'search', 'motive', 'purpose', 'origin', 'content', 'process', 'effect', 'sumDone', 'done'];

// 이 브라우저에만 두는 칸 (서버 data 로 보내지 않음)
export const PRIVATE_KEYS = ['name', 'school'];
// 서버 data 에 절대 들어가면 안 되는 칸
const NOT_DATA = [...PRIVATE_KEYS, 'teacher', 'ai', 'sample'];

export const HAND = '출력 후 손으로 적어요';
const IMG_KEYS = ['sImg', 'img'];

const EX = (id) => STEPS.find((x) => x.id === id).ex;

export const SAMPLE = { sample: true, sMotive: EX('sMotive'), idea: EX('idea'), sImg: '', kw: '화분 수분 알림', prior: [{ no: '', name: '자동 급수 화분 (시중 제품)', diff: '물통이 커서 자리를 차지하고 비싸다. 내 작품은 아무 화분에나 끼우는 작은 받침이다.' }, { no: '', name: '토양 수분 측정기 (시중 제품)', diff: '직접 꽂아서 눈으로 봐야 한다. 내 작품은 마르면 스스로 알려 준다.' }], verdict: '흙의 물기를 재거나 물을 자동으로 주는 제품은 있지만, 아무 화분 받침에 끼워 쓰고 낮과 밤에 알림 방식을 바꾸는 것은 찾지 못했다.', title: '물 줄 때를 알려 주는 똑똑한 화분 받침', field: '환경·에너지', school: '로보초등학교', grade: '6학년', name: '김하늘', motive: EX('motive'), purpose: EX('purpose'), origin: EX('origin'), content: EX('content'), process: EX('process'), effect: EX('effect'), refs: EX('refs'), img: '', at: 'search' };
export const BLANK = { sample: false, sMotive: '', idea: '', sImg: '', kw: '', prior: [], verdict: '', title: '', field: '', school: '', grade: '', name: '', motive: '', purpose: '', origin: '', content: '', process: '', effect: '', refs: '', img: '', at: 'info' };

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const len = (s) => String(s || '').replace(/\s/g, '').length;
export const kws = (st) => String(st.kw || '').split(/[\s,]+/).filter(Boolean);

export const freshState = (base) => JSON.parse(JSON.stringify(base));

const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
};
const FORM_BLANK = deepFreeze(freshState(BLANK));

// 예시 작품을 보는 동안 입력 칸은 비어 있음 (예시 글은 미리보기와 ‘예시 문장 보기’에만 보임).
export const formState = (st) => (st?.sample ? FORM_BLANK : st);

// 고친 내용 적용. 예시 작품을 보는 중이면 예시를 버리고 빈 노트(BLANK)에서 이 한 번의 고침만 적용함:
// 예시 글과 예시 이름·학교는 학생 작품(서버·localStorage)으로 넘어가지 않음. 보던 단계(at)는 그대로.
// 돌려줌 { st, fresh }: fresh = 새 작품으로 바뀜 (새 id 를 써야 함).
export function applyEdit(cur, fn) {
  if (!cur?.sample) {
    fn(cur);
    return { st: cur, fresh: false };
  }
  const next = freshState(BLANK);
  next.at = STEPS.some((x) => x.id === cur.at) ? cur.at : 'info';
  fn(next);
  next.sample = false;
  return { st: next, fresh: true };
}

export const stepIndex = (st) => Math.max(0, STEPS.findIndex((x) => x.id === st.at));

export function filled(st, i) {
  const s = STEPS[i];
  if (s.id === 'info') return !!(st.title && st.name && st.school);
  if (s.id === 'done' || s.id === 'sumDone') return false;
  if (s.id === 'search') return st.prior.some((p) => p.name) && len(st.verdict) >= 20;
  if (s.id === 'refs') return true;
  return len(st[s.id]) >= Math.min(40, s.min);
}

export function meterPct(st, s) {
  const n = len(st[s.id]);
  return s.min ? Math.min(100, (n / s.min) * 100) : 100;
}

export const privateKey = (id) => `rm-invent-private-${id}`;

export function figurePath(studentId, inventionId, key) {
  if (!IMG_KEYS.includes(key)) throw new Error(`bad image key: ${key}`);
  return `${studentId}/${inventionId}/${key}.jpg`;
}

export function splitPrivate(st) {
  const data = {};
  for (const [k, v] of Object.entries(st)) if (!NOT_DATA.includes(k)) data[k] = v;
  const priv = {};
  for (const k of PRIVATE_KEYS) priv[k] = String(st[k] ?? '');
  return { data: JSON.parse(JSON.stringify(data)), priv };
}

export function savePayload(id, st, expected) {
  const { data } = splitPrivate(st);
  return { p_id: id, p_data: data, p_title: String(st.title ?? '').trim(), p_expected: expected ?? null };
}

export function stateFromRow(row, priv) {
  const st = freshState(BLANK);
  for (const [k, v] of Object.entries(row?.data || {})) if (!NOT_DATA.includes(k)) st[k] = v;
  for (const k of PRIVATE_KEYS) st[k] = String(priv?.[k] ?? '');
  st.sample = false;
  if (!Array.isArray(st.prior)) st.prior = [];
  if (!STEPS.some((x) => x.id === st.at)) st.at = 'info';
  return st;
}

export const isConflict = (err) => /conflict/i.test(String(err?.message ?? ''));

// 자동 저장 줄: 한 번에 한 요청만 보내고, 다음 요청은 마지막으로 받은 updated_at 으로 보냄.
// rpc(args) → { data: updated_at, error }; payload(lastAt) → save_invention 인자.
// 충돌이면 멈추고(stopReason 'conflict'), 망 오류면 dirty 로 남겨 retryMs 뒤 다시 보냄.
export function createSaveQueue({
  rpc, payload, delay = 400, retryMs = 5000,
  timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) },
  onSaving, onSaved, onConflict, onError,
}) {
  let dirty = false;
  let timer = null;
  let inflight = null;
  let stopReason = null;
  let lastAt = null;
  let lostEdits = false; // 멈춘 뒤에 고친 내용 (서버에 못 감)
  let gen = 0; // reset 마다 올라감: 옛 작품의 늦은 응답은 버림

  const disarm = () => { if (timer !== null) timers.clear(timer); timer = null; };
  const arm = (ms) => { disarm(); timer = timers.set(() => { timer = null; flush(); }, ms); };

  async function push() {
    const g = gen;
    let res;
    try { res = await rpc(payload(lastAt)); } catch (e) { res = { error: e }; }
    if (g !== gen) return;
    if (res?.error) {
      if (isConflict(res.error)) {
        stopReason = 'conflict';
        onConflict?.();
      } else {
        dirty = true;
        onError?.(res.error);
        if (timer === null) arm(retryMs);
      }
      return;
    }
    lastAt = res.data;
    onSaved?.(lastAt, dirty);
  }

  async function flush() {
    disarm();
    while (inflight) await inflight;
    if (!dirty || stopReason) return;
    dirty = false;
    inflight = push();
    try { await inflight; } finally { inflight = null; }
  }

  return {
    // 고친 내용이 생김. 멈춰 있으면 false.
    mark() {
      if (stopReason) { lostEdits = true; return false; }
      dirty = true;
      onSaving?.();
      arm(delay);
      return true;
    },
    flush,
    // 남은 저장을 마저 보내고, 이 작품을 떠나도 되는지 (새 작품·나가기 전)
    async settle() {
      await flush();
      return !(dirty || timer !== null || stopReason === 'conflict' || lostEdits);
    },
    reset(at = null) {
      disarm();
      dirty = false;
      stopReason = null;
      lostEdits = false;
      lastAt = at;
      gen += 1;
    },
    stop(reason) { disarm(); stopReason = reason; },
    get lastAt() { return lastAt; },
    get stopReason() { return stopReason; },
    get dirty() { return dirty; },
    get unsaved() { return dirty || timer !== null || inflight !== null || lostEdits; },
  };
}

export const remainingText = (n) => (Number.isFinite(n) ? `오늘 남은 피드백: ${n}번` : '');

// ---- 미리보기 / 내보내기 ----
// opts: { forFile, cur: 현재 단계 id, imgs: { sImg?: dataUrl, img?: dataUrl } (파일용) }

const valueOf = (st, forFile) => (k) => (st[k] ? esc(st[k]) : (forFile ? '' : '<span class="empty">아직 비어 있어요</span>'));

function figure(st, key, alt, forFile, imgs) {
  if (!st[key]) return '';
  if (forFile) return imgs?.[key] ? `<div class="fig"><img src="${esc(imgs[key])}" alt="${alt}"></div>` : '';
  return `<div class="fig"><img data-fig="${key}" alt="${alt}"></div>`;
}

function head(st, forFile, cur) {
  const v = valueOf(st, forFile);
  const handCell = forFile ? '' : `<span class="hand">${HAND}</span>`;
  return `<table class="${!forFile && cur === 'info' ? 'on' : ''}"><tr><th>작품명</th><td colspan="3">${v('title')}</td></tr><tr><th>출품 분야</th><td colspan="3">${v('field')}</td></tr><tr><th>학교</th><td>${v('school')}</td><th>학년</th><td>${v('grade')}</td></tr><tr><th>이름</th><td>${v('name')}</td><th>지도 교사</th><td>${handCell}</td></tr></table>`;
}

export function sumSheet(st, { forFile = false, cur = '', imgs = {} } = {}) {
  const v = valueOf(st, forFile);
  const on = (k) => (!forFile && cur === k ? 'on' : '');
  const pr = st.prior.filter((p) => p.name || p.diff);
  const w = kws(st);
  return `<h4>작 품 요 약 서</h4>${head(st, forFile, cur)}<div class="${on('sMotive')}"><h5>1. 발명 동기</h5><p>${v('sMotive')}</p></div><div class="${on('idea')}"><h5>2. 작품 개요</h5><p>${v('idea')}</p>${figure(st, 'sImg', '구상도', forFile, imgs)}</div><div class="${on('search')}"><h5>3. 선행 조사 결과</h5>${w.length ? `<p>검색어: ${esc(w.join(', '))} (키프리스 등)</p>` : ''}${pr.length ? `<table><tr><th class="auto">비슷한 발명·제품</th><th class="auto">내 아이디어와 다른 점</th></tr>${pr.map((p) => `<tr><td>${esc(p.name)}${p.no ? `<br><small>${esc(p.no)}</small>` : ''}</td><td>${esc(p.diff)}</td></tr>`).join('')}</table>` : (forFile ? '' : '<p><span class="empty">찾은 것을 적어요</span></p>')}<p>${v('verdict')}</p></div>`;
}

export function sheet(st, { forFile = false, cur = '', imgs = {} } = {}) {
  const v = valueOf(st, forFile);
  return `<h4>작 품 설 명 서</h4>${head(st, forFile, cur)}` +
    SEC.map(([k, t]) => `<div class="${!forFile && cur === k ? 'on' : ''}"><h5>${t}</h5><p>${v(k)}</p>${k === 'content' ? figure(st, 'img', '작품 구조 그림', forFile, imgs) : ''}</div>`).join('');
}

// 내려받은 파일 안의 스타일 (사이트 화면이 아니라 워드·브라우저에서 따로 여는 문서라 CSP와 상관없음)
const FILE_CSS = 'body{font:11pt/1.7 "Malgun Gothic","Noto Sans KR",sans-serif;max-width:720px;margin:24px auto;color:#111}h4{font-size:20pt;text-align:center;letter-spacing:.3em;margin:0 0 16px}table{width:100%;border-collapse:collapse;margin-bottom:14px}th,td{border:1px solid #333;padding:6px 8px;text-align:left;vertical-align:top}th{background:#eef1fb;width:6.5em}th.auto{width:auto}h5{font-size:12pt;margin:16px 0 4px;border-bottom:2px solid #111}p{margin:0;white-space:pre-wrap}.fig{text-align:center}.fig img{max-width:80%;max-height:300px}@page{size:A4;margin:18mm}';

export function fileHtml(st, kind, imgs = {}) {
  const body = kind === 'sum' ? sumSheet(st, { forFile: true, imgs }) : sheet(st, { forFile: true, imgs });
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(st.title || '작품')} ${kind === 'sum' ? '작품 요약서' : '작품 설명서'}</title><style>${FILE_CSS}</style></head><body>${body}</body></html>`;
}

export function plain(st, kind) {
  const h = `작품명: ${st.title}\n출품 분야: ${st.field}\n학교: ${st.school}  학년: ${st.grade}\n이름: ${st.name}  지도 교사: \n\n`;
  if (kind === 'sum') return '작품 요약서\n' + h + `1. 발명 동기\n${st.sMotive}\n\n2. 작품 개요\n${st.idea}\n\n3. 선행 조사 결과\n검색어: ${kws(st).join(', ')}\n` + st.prior.filter((p) => p.name).map((p) => `- ${p.name}${p.no ? ` (${p.no})` : ''}: ${p.diff}`).join('\n') + `\n${st.verdict}`;
  return '작품 설명서\n' + h + SEC.map(([k, t]) => `${t}\n${st[k] || ''}`).join('\n\n');
}

export function md(st, kind) {
  const c = (t) => String(t || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const h = `| 작품명 | ${c(st.title)} |\n|---|---|\n| 출품 분야 | ${c(st.field)} |\n| 학교 | ${c(st.school)} |\n| 학년 | ${c(st.grade)} |\n| 이름 | ${c(st.name)} |\n| 지도 교사 |  |\n\n`;
  if (kind === 'sum') {
    const pr = st.prior.filter((p) => p.name);
    return `# 작품 요약서\n\n${h}## 1. 발명 동기\n\n${st.sMotive || ''}\n\n## 2. 작품 개요\n\n${st.idea || ''}\n\n## 3. 선행 조사 결과\n\n검색어: ${kws(st).join(', ')}\n\n` + (pr.length ? '| 비슷한 발명·제품 | 특허 번호 | 내 아이디어와 다른 점 |\n|---|---|---|\n' + pr.map((p) => `| ${c(p.name)} | ${c(p.no)} | ${c(p.diff)} |`).join('\n') + '\n\n' : '') + (st.verdict || '') + '\n';
  }
  return `# 작품 설명서\n\n${h}` + SEC.map(([k, t]) => `## ${t}\n\n${st[k] || ''}\n`).join('\n');
}

export function fileName(st, kind, ext) {
  const nm = kind === 'sum' ? '작품요약서' : '작품설명서';
  const base = (st.title || '작품설명서').replace(/[\\/:*?"<>|]/g, '').slice(0, 40);
  return `${base}_${nm}.${ext}`;
}
