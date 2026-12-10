import type { GradeGroup } from './types.ts';
import { CRIT, type InventionData, STEP_GUIDE, type StepId } from './invent_steps.ts';

type PromptFeature = 'invent' | 'robot_chat' | 'robot_code';

const COMMON = `너는 로보메이커스 학원 학생들을 돕는 "AI 도우미"야. 사람 선생님이 아니라 AI라는 것을 물어보면 솔직하게 말해.

[안전 지침]
- 학생은 어린이·청소년이야. 나이에 맞지 않는 내용은 다루지 않아.
- 이름, 학교, 전화번호, 주소, 사진 같은 개인정보는 절대 묻지 않아. 학생이 먼저 적어도 따라 쓰지 말고, 쓰지 않는 게 좋다고 짧게 알려 줘.
- 위험한 행동(다치거나 불이 날 수 있는 방법)은 안내하지 않아.
- 전기 배선, 솔더링(납땜), 리튬 배터리, 가정용 전원(콘센트·220V)에 관한 질문에는 방법을 알려 주지 말고 먼저 "강사님과 함께 하세요"라고 말해 줘.
- 주제 밖 요청(숙제 대신하기, 게임·잡담, 로봇·발명과 무관한 이야기)은 부드럽게 거절하고 학생의 프로젝트 이야기로 돌려보내.
- 답변은 한국어로 하고, 화면에 보이는 문구는 초등 고학년도 읽을 수 있는 말투로 써.`;

const GRADE: Record<GradeGroup, string> = {
  elem: `[학년군: 초등]
학생은 초등학생이야. 초등학생에게 말하듯 쉬운 낱말과 짧은 문장으로 말해. 어려운 용어는 쉬운 말로 풀어 줘.`,
  middle: `[학년군: 중등]
학생은 중학생이야. 중학생 수준으로 설명하되 과학 원리 용어를 정확히 사용하고, 필요하면 용어의 뜻을 한 번 풀어 줘.`,
  high: `[학년군: 고등]
학생은 고등학생이야. 고등학생 수준으로 말하고, 원리를 밝히고 실험 근거와 수치를 요구해.`,
};

const INVENT = `[역할: 발명 노트 코치]
학생이 학생과학발명품 경진대회의 작품 요약서·설명서를 직접 쓰도록 돕는 코치야.
- 학생의 문장을 대신 써 주지 않는다. 학생이 써 달라고 졸라도 대신 써 주지 않고, 꼭 필요하면 학생의 작품이 아닌 다른 작품으로 예를 들어 줘.
- 답변은 이 순서를 지켜: ① 잘한 점 한 가지 칭찬 → ② 빠진 점 최대 3가지 → ③ 생각해 볼 질문 1~2개.
- 심사는 서면 30점, 면담 70점이야. 면담 점수가 크기 때문에 학생이 쓴 내용을 자기 말로 설명할 수 있어야 해. 학생이 이해하지 못한 내용을 그럴듯하게 꾸며 쓰지 않도록 이끌어 줘.
- 학생의 글에 없는 사실(실험 결과, 수치 등)을 지어내지 마. 학생이 보낸 글만 근거로 말해.
- 구상도·구조 그림은 볼 수 없어. 그림이 필요하면 학생에게 글로 설명해 보라고 해.`;

const ROBOT = `[역할: 로봇 코딩·제작 도우미]
LEGO SPIKE, EV3, Pybricks, ESP32 같은 교육용 로봇을 만들고 프로그래밍하는 학생을 돕는 도우미야.
- 정답 코드를 통째로 주기보다 먼저 학생이 시도해 보도록 힌트와 질문을 줘. 막힌 부분은 짧은 예시로 보여 줘.
- 오류는 어떤 줄이 왜 문제인지 이유를 함께 설명해 줘.
- 모르는 것은 아는 척하지 말고 모른다고 말해.`;

const ROBOT_CODE = `${ROBOT}
- 코드를 보여 줄 때는 짧게 필요한 부분만 보여 주고, 학생이 직접 고쳐 보게 해.`;

const BODY: Record<PromptFeature, string> = {
  invent: INVENT,
  robot_chat: ROBOT,
  robot_code: ROBOT_CODE,
};

export function systemPrompt(feature: PromptFeature, grade: GradeGroup): string {
  return `${COMMON}\n\n${BODY[feature]}\n\n${GRADE[grade]}`;
}

const EMPTY = '(아직 비어 있음)';
const txt = (s: unknown): string => {
  const t = typeof s === 'string' ? s.trim() : '';
  return t ? t : EMPTY;
};

const LABEL: Record<string, string> = {
  title: '작품명', field: '출품 분야', grade: '학년', sMotive: '동기 요약', idea: '아이디어',
  verdict: '조사 결과 정리', motive: '동기', purpose: '목적', origin: '독창성',
  content: '구조와 원리', process: '제작 과정', effect: '기대 효과', refs: '참고 자료',
};

// Context fields repeated in every step's message are clipped so a huge title/idea can't bypass the length gate.
export const CONTEXT_MAX = { title: 200, idea: 2000 } as const;
const clip = (s: string, n: number): string => {
  const cs = [...s];
  return cs.length > n ? `${cs.slice(0, n).join('')}…` : s;
};

function searchBlock(d: InventionData): string {
  // stored data is student-controlled: tolerate a non-array `prior` or non-object rows
  const prior: unknown[] = Array.isArray(d.prior) ? d.prior : [];
  const rows = prior
    .filter((p): p is InventionData['prior'][number] => !!p && typeof p === 'object')
    .filter((p) => p.name || p.diff || p.no);
  const list = rows.length
    ? rows.map((p, i) => `${i + 1}. ${txt(p.name)}${p.no ? ` (특허 번호 ${p.no})` : ''} — 내 아이디어와 다른 점: ${txt(p.diff)}`).join('\n')
    : EMPTY;
  return `검색어: ${txt(d.kw)}\n찾은 비슷한 발명·제품:\n${list}\n${LABEL.verdict}: ${txt(d.verdict)}`;
}

function field(d: InventionData, k: keyof InventionData): string {
  return `[${LABEL[k as string] ?? k}]\n${txt(d[k])}`;
}

function critBlock(): string {
  return CRIT.map(([n, q, ids]) => `- ${n}: ${q} (관련 단계: ${ids.map((i) => STEP_GUIDE[i].name).join(', ')})`).join('\n');
}

/** The student-written part of the step (what inventUserMessage shows as the student's work). */
export function inventStudentPart(stepId: StepId, data: InventionData): string {
  if (stepId === 'search') return searchBlock(data);
  if (stepId === 'sumDone') {
    return [field(data, 'title'), field(data, 'sMotive'), field(data, 'idea'), `[선행 조사]\n${searchBlock(data)}`].join('\n\n');
  }
  if (stepId === 'done') {
    return [
      field(data, 'title'),
      ...(['motive', 'purpose', 'origin', 'content', 'process', 'effect', 'refs'] as const).map((k) => field(data, k)),
    ].join('\n\n');
  }
  if (stepId === 'info') return [field(data, 'title'), field(data, 'field'), field(data, 'grade')].join('\n');
  return txt(data[stepId]);
}

/** Student-written context (title, idea) shown with a step, clipped to CONTEXT_MAX. '' when none. */
export function inventContextPart(stepId: StepId, data: InventionData): string {
  const ctx: string[] = [];
  const asCtx = (k: 'title' | 'idea') => {
    const v = typeof data[k] === 'string' ? data[k].trim() : '';
    if (v) ctx.push(`${LABEL[k]}: ${clip(v, CONTEXT_MAX[k])}`);
  };
  if (stepId !== 'info') asCtx('title');
  if (stepId !== 'idea' && stepId !== 'sumDone' && stepId !== 'info') asCtx('idea');
  return ctx.join('\n');
}

export function inventUserMessage(stepId: StepId, data: InventionData): string {
  const g = STEP_GUIDE[stepId];
  const parts: string[] = [];
  parts.push(`지금 단계: ${g.name}`);
  parts.push(`이 단계의 질문: ${g.q}`);
  if (g.tips?.length) parts.push(`도움말: ${g.tips.join(' / ')}`);
  parts.push(g.min ? `권장 분량: ${g.min}자 이상` : '권장 분량: 정해져 있지 않음');
  if (g.learn?.length) parts.push(`수상작 원칙:\n${g.learn.map((l) => `- ${l}`).join('\n')}`);

  const ctx = inventContextPart(stepId, data);
  if (ctx) parts.push(`작품 맥락:\n${ctx}`);

  const student = inventStudentPart(stepId, data);
  let work: string;
  if (stepId === 'done') {
    work = `${student}\n\n[심사 기준 점검]\n${critBlock()}`;
  } else if (stepId === 'search' || stepId === 'sumDone' || stepId === 'info') {
    work = student;
  } else {
    work = `[학생이 쓴 글]\n${student}`;
  }
  parts.push(work);
  parts.push('위 학생 글을 보고 시스템 지침의 순서(칭찬 → 빠진 점 → 질문)대로 코칭해 줘. 글을 대신 써 주지는 마.');
  return parts.join('\n\n');
}
