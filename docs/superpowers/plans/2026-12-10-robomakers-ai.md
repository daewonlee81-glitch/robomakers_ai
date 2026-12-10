# 로보메이커스 AI 도구 구축 계획 (발명 노트 + 로봇 코딩 도우미)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 학생이 학생 코드로 로그인해 집과 학원에서 발명 노트(AI 피드백)와 로봇 코딩 도우미를 쓰고, 강사가 계정·대화·비용을 관리하는 웹 도구를 2027-02-01에 연다.

**Architecture:** 정적 화면(`web/`)은 넷플라이 ai.robomakers.co.kr에 올리고, 로그인·데이터·그림은 전용 Supabase 프로젝트(Auth, Postgres+RLS, Storage)에 둔다. Claude 호출은 Supabase Edge Function `chat` 하나가 맡아 한도 확인 → 내용 검사 → 모델 호출(스트리밍) → 사용량 기록을 순서대로 처리하고, 계정 관리는 `admin` 함수가 맡는다. API 키는 Edge Function 비밀값에만 있다.

**Tech Stack:** Supabase (Postgres 15, RLS, Storage, pg_cron, Edge Functions/Deno + TypeScript), Anthropic Messages API (fetch 직접 호출, 스트리밍), 바닐라 HTML/JS + `@supabase/supabase-js@2` (jsdelivr ESM), Netlify 정적 호스팅, Deno test.

**Spec:** 설계 문서 「로보메이커스 AI 로봇제작 도구 — 전체 구조 설계」 https://claude.ai/artifact/A1YY48vHRuKJcwPCcCpTB6 · 기존 발명 노트 도구 https://claude.ai/artifact/NNLRrVzZrwf5sjmAxTQQ3r (`invent/index.html`)

## Global Constraints

- 모델 ID는 코드에 고정하지 않고 `settings`에서 읽는다. 초기값: Haiku `claude-haiku-5-5`, Sonnet `claude-sonnet-5-5`.
- 요금(100만 토큰당 USD, 프롬프트 10만 토큰 이하): Haiku 입력 0.10 / 출력 0.50 / 캐시 쓰기(5분) 0.125 / 캐시 읽기 0.01. Sonnet 입력 2 / 출력 10 / 캐시 쓰기(5분) 2.50 / 캐시 읽기 0.10.
- 기능별 모델·답변 상한: `invent` Sonnet 1,500 · `robot_chat` Haiku 1,500 · `robot_code` Sonnet 4,000 · `moderation` Haiku 200 · `summary` Haiku 600.
- 학생별 하루 한도: `invent` 30회 · `robot_chat` 60회 · `robot_code` 15회. 하루 기준은 한국 시간(KST) 00:00.
- 이용 시간 07:00~23:00 KST. 밖이면 요청을 막고 안내 문구를 보인다.
- 학원 월 예산 $40(KST 달력 월). 80%($32)에 텔레그램 알림 1회, 100%에 `robot_code` 차단·`invent`는 Haiku로 낮춤.
- 학생 실명·연락처·학교는 서버에 저장하지 않는다. 발명 노트의 `name`, `school`은 브라우저(localStorage)에만 둔다.
- 발명 노트에서 지도 교사 입력 칸은 없앤다. 요약서·설명서의 지도 교사 칸은 비워 두고 학생이 출력 후 손으로 적는다.
- AI는 발명 노트 문장을 대신 써 주지 않는다. 구상도·구조 그림은 Storage에 저장만 하고 AI에 보내지 않는다. 웹 검색 도구는 쓰지 않는다.
- 학생 로그인: 학생 코드(예: `RM27-01`) + 6자리 숫자 비밀번호. 내부 이메일 `<코드 소문자>@students.robomakers.co.kr`.
- 화면의 모든 문구는 한국어, 초등 고학년도 읽을 수 있는 말투. 대화창 상단에 "AI 도우미와 대화 중입니다" 고정 표시.
- 강사 1명. 텔레그램 알림은 그 강사에게만 간다(봇 @robomakersgimpo_bot).
- 이 계획 밖: 대회별 공식 양식 반영(공식 양식 확인 후 별도 작업), 사진을 AI에 보내기, 여러 강사 권한.
- Anthropic API 키, 텔레그램 봇 토큰은 이대원 매니저가 Supabase 대시보드에서 직접 비밀값으로 입력한다. 구현자는 키 값을 다루지 않는다.

## Review Focus

1. **같은 작품을 두 기기에서 동시에 고침** — 학원 PC와 집 태블릿에 둘 다 열려 있으면 오래된 쪽이 새 글을 덮어쓰면 안 된다. 저장 시 `updated_at`을 비교해 충돌하면 저장을 거부하고 "다른 기기에서 고친 내용이 있어요"를 보인다. (Task 1, Task 8)
2. **답변 도중 끊김** — 학생이 창을 닫거나 망이 끊겨도 이미 쓴 토큰은 기록되고 한도에 반영돼야 한다. 화면은 "답변이 끊겼어요. 다시 해 볼까요?"를 보인다. (Task 5, Task 7)
3. **날짜 경계** — 서버는 UTC로 돈다. 2027-02-01 00:30 KST(= 01-31 15:30 UTC)의 요청은 2월 1일 한도·2월 예산에 들어가야 한다. (Task 2)
4. **아주 긴 입력** — 코드를 통째로 붙여 넣어 수만 자가 오면 비용이 튄다. 입력 12,000자 초과는 호출 전에 거절하고 "글이 너무 길어요. 문제가 있는 부분만 붙여 주세요"를 보인다. (Task 2, Task 5)
5. **수업 중 계정 정지·비밀번호 초기화** — 강사가 정지하거나 비밀번호를 바꾸면 이미 열린 화면의 다음 요청부터 거절돼야 한다(403 `not_active`). (Task 5, Task 6)

---

## 파일 구조

```
robomakers_ai/
  supabase/
    migrations/0001_schema.sql        테이블·RLS·Storage·설정 기본값·사용량 함수
    migrations/0002_purge.sql         보관 기간 지난 기록 삭제 함수 + pg_cron
    functions/_shared/
      cost.ts        토큰 사용량 → USD
      kst.ts         KST 날짜·월·이용 시간 판정
      limits.ts      한도·예산 판정 (순수 함수)
      pii.ts         전화번호·이메일·주민번호·주소 가리기, 입력 길이 검사
      invent_steps.ts 발명 노트 13단계 질문·도움말·수상작 원칙·심사 기준 (기존 도구에서 옮김)
      prompts.ts     기능·학년군별 시스템 프롬프트, 발명 노트 사용자 메시지 조립
      history.ts     로봇 대화 최근 10개 + 요약 조립
      anthropic.ts   Messages API 호출(스트리밍/일반), 사용량 파싱
      moderation.ts  Haiku 판정 → {flag, reason}
      telegram.ts    알림 보내기
      db.ts          service-role 클라이언트, 사용량 조회·기록
      *_test.ts      위 모듈별 Deno 테스트
    functions/chat/index.ts
    functions/admin/index.ts
  web/
    index.html  login.js        로그인
    app.js                      공용: supabase 클라이언트, 세션, chatStream(), 남은 사용량
    invent/index.html           발명 노트 (기존 도구 이식)
    robot/index.html robot.js   로봇 코딩 도우미
    admin/index.html admin.js   강사 화면
  netlify.toml
```

공용 타입 (`supabase/functions/_shared/types.ts`):

```ts
export type Feature = 'invent' | 'robot_chat' | 'robot_code' | 'moderation' | 'summary';
export type GradeGroup = 'elem' | 'middle' | 'high';
export type Usage = { input_tokens: number; output_tokens: number;
  cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
export type Settings = { models: { haiku: string; sonnet: string };
  daily_limits: { invent: number; robot_chat: number; robot_code: number };
  hours: { start: number; end: number }; monthly_budget_usd: number;
  max_input_chars: number; budget_alert_sent_month: string | null };
export type Gate = { ok: true; model: 'haiku' | 'sonnet' } |
  { ok: false; code: 'outside_hours' | 'daily_limit' | 'budget_exceeded' | 'too_long'; message: string };
```

---

### Task 1: 전용 Supabase 프로젝트, 스키마, 접근 규칙

**Files:**
- Create: `supabase/migrations/0001_schema.sql`
- Test: `supabase/tests/rls_check.sql`

**Interfaces:**
- Produces: 테이블 `classes(id, name, project_end_date)`, `students(id uuid = auth.users.id, code, nickname, class_id, grade_group, role 'student'|'teacher', active, consent_on date, daily_limits jsonb null)`, `inventions(id, student_id, title, data jsonb, updated_at)`, `conversations(id, student_id, title, summary, summarized_upto int, created_at)`, `messages(id, student_id, feature, conversation_id null, invention_id null, step_id null, role 'user'|'assistant'|'internal' (internal = 내용 검사·요약 호출 비용 기록용, content에는 판정 결과만), content, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, cost_usd numeric(10,6), blocked bool, created_at)`, `flags(id, student_id, message_id, direction 'input'|'output', reason, reviewed bool, created_at)`, `settings(id int = 1, value jsonb)`. 함수 `is_teacher() returns bool`, `save_invention(p_id uuid, p_data jsonb, p_title text, p_expected timestamptz) returns timestamptz` (충돌 시 예외 `conflict`), `usage_today(p_student uuid, p_feature text) returns int`, `cost_this_month() returns numeric`. Storage 버킷 `figures`(비공개), 경로 `<student_id>/<invention_id>/<sImg|img>.jpg`.

- [ ] **Step 1: 프로젝트 비용을 확인하고 승인받는다**
  Supabase MCP `list_organizations` → 새 프로젝트 비용 조회 → 이대원 매니저에게 금액을 말하고 승인을 받는다. 승인 전에는 만들지 않는다.
- [ ] **Step 2: 프로젝트 생성** — 이름 `robomakers-ai`, 지역 `ap-northeast-2`(서울). `get_project`가 `ACTIVE_HEALTHY`이면 통과.
- [ ] **Step 3: RLS 검사 SQL을 먼저 쓴다** (`supabase/tests/rls_check.sql`) — 학생 A, 학생 B, 강사를 임시로 만들고 `set local role authenticated; set local request.jwt.claims = '{"sub":"<A>"}'` 상태에서:
  - A는 `select count(*) from inventions where student_id = '<B>'` → 0
  - A는 `insert into messages ...` → 권한 오류
  - A는 `update students set active = true where id = '<A>'` → 0행 또는 권한 오류
  - 강사는 B의 inventions → 1
  - A가 `save_invention(id, data, title, '<오래된 updated_at>')` → `conflict` 예외 *(Review Focus 1)*
  - 끝에 `rollback`.
- [ ] **Step 4: 실행해 실패 확인** — `execute_sql`로 실행 → 테이블이 없어 실패.
- [ ] **Step 5: `0001_schema.sql` 작성 후 `apply_migration`**
  - RLS: 학생은 자기 `students`·`inventions`·`conversations`·`messages`만 select, `inventions`는 `save_invention()`으로만 씀(security definer, `auth.uid()` 소유 확인). `messages`·`flags`·`settings` 쓰기는 service role만. 강사(`is_teacher()`)는 전부 select.
  - `settings` 기본값에 Global Constraints의 모델 ID·한도·시간·예산·`max_input_chars: 12000` 을 넣는다.
  - `usage_today`는 `created_at`을 `Asia/Seoul` 날짜로 바꿔 오늘·해당 기능·`role='user'`·`blocked=false` 수를 센다. `cost_this_month`는 KST 이번 달 `cost_usd` 합.
  - Storage `figures` 정책: 경로 첫 폴더가 `auth.uid()`인 학생만 읽기/쓰기, 강사는 읽기.
- [ ] **Step 6: Step 3 검사를 다시 실행해 모두 기대값 확인**
- [ ] **Step 7: `get_advisors`(security)에서 RLS 경고가 없는지 확인**
- [ ] **Step 8: 강사 계정 생성** — 코드 `TEACHER`, 6자리 비밀번호를 만들어 이대원 매니저에게만 전달. `students.role = 'teacher'`.
- [ ] **Step 9: Commit** `git add supabase/ && git commit -m "feat(db): schema, RLS, storage for robomakers-ai"`

---

### Task 2: 시간·비용·한도·입력 검사 (순수 함수)

**Files:**
- Create: `supabase/functions/_shared/{types,kst,cost,limits,pii}.ts`
- Test: `supabase/functions/_shared/{kst,cost,limits,pii}_test.ts`

**Interfaces:**
- Produces:
  - `kstDay(d: Date): string` ('YYYY-MM-DD'), `kstMonth(d: Date): string` ('YYYY-MM'), `inHours(d: Date, h: {start:number,end:number}): boolean`
  - `costUsd(model: 'haiku'|'sonnet', u: Usage): number`
  - `gate(args: { now: Date; feature: 'invent'|'robot_chat'|'robot_code'; usedToday: number; monthCost: number; inputChars: number; settings: Settings; studentLimits?: Partial<Settings['daily_limits']> }): Gate`
  - `maskPII(text: string): { text: string; found: boolean }`

- [ ] **Step 1: 테스트 작성** (Deno: `npm i -g deno` 후 사용)

```ts
Deno.test('kstDay crosses midnight', () => {
  assertEquals(kstDay(new Date('2027-01-31T15:30:00Z')), '2027-02-01'); // Review Focus 3
  assertEquals(kstMonth(new Date('2027-02-28T15:00:00Z')), '2027-03');
});
Deno.test('inHours', () => {
  const h = {start:7, end:23};
  assertEquals(inHours(new Date('2027-01-31T21:59:00Z'), h), false); // 02-01 06:59 KST
  assertEquals(inHours(new Date('2027-01-31T22:00:00Z'), h), true);  // 02-01 07:00 KST
  assertEquals(inHours(new Date('2027-02-01T13:59:00Z'), h), true);  // 22:59 KST
  assertEquals(inHours(new Date('2027-02-01T14:00:00Z'), h), false); // 23:00 KST
});
Deno.test('costUsd sonnet', () => {
  assertAlmostEquals(costUsd('sonnet', {input_tokens:1_000_000, output_tokens:100_000,
    cache_read_input_tokens:1_000_000, cache_creation_input_tokens:0}), 2 + 1 + 0.10, 1e-9);
});
Deno.test('gate', () => {
  const s = DEFAULT_SETTINGS; const now = new Date('2027-02-01T05:00:00Z'); // 14:00 KST
  assertEquals(gate({now, feature:'robot_code', usedToday:15, monthCost:0, inputChars:10, settings:s}),
    {ok:false, code:'daily_limit', message:'오늘 코드 작업은 다 썼어요. 내일 다시 할 수 있어요.'});
  assertEquals(gate({now, feature:'invent', usedToday:0, monthCost:40, inputChars:10, settings:s}), {ok:true, model:'haiku'});
  assertEquals(gate({now, feature:'robot_code', usedToday:0, monthCost:40, inputChars:10, settings:s}).ok, false);
  assertEquals(gate({now, feature:'robot_chat', usedToday:0, monthCost:0, inputChars:12_001, settings:s}).code, 'too_long'); // Review Focus 4
  assertEquals(gate({now:new Date('2027-02-01T14:30:00Z'), feature:'invent', usedToday:0, monthCost:0, inputChars:10, settings:s}).code, 'outside_hours'); // 23:30 KST
  assertEquals(gate({now, feature:'robot_chat', usedToday:5, monthCost:0, inputChars:10, settings:s, studentLimits:{robot_chat:5}}).code, 'daily_limit');
});
Deno.test('maskPII', () => {
  assertEquals(maskPII('엄마 번호 010-1234-5678 이야').text, '엄마 번호 [가림] 이야');
  assertEquals(maskPII('a@b.com, 060101-3123456').text, '[가림], [가림]');
  assertEquals(maskPII('김포한강1로 250 골든타임빌딩').found, true);
  assertEquals(maskPII('모터를 90도 돌려요').found, false);
});
```

- [ ] **Step 2: 실행해 실패 확인** — `deno test supabase/functions/_shared/` → 모듈 없음으로 FAIL
- [ ] **Step 3: 구현** — `gate` 순서: 길이 → 시간 → 예산(100% 이상이면 `robot_code` 거절 `budget_exceeded`, `invent`는 `model:'haiku'`) → 하루 한도(학생별 값 우선). 기본 모델: invent·robot_code → sonnet, robot_chat → haiku. 거절 문구는 테스트와 같은 말투로 각 코드마다 하나씩 정한다.
- [ ] **Step 4: 실행해 통과 확인** — 모든 테스트 PASS
- [ ] **Step 5: Commit** `feat(shared): kst, cost, gate, pii`

---

### Task 3: 발명 노트 단계 자료와 프롬프트

**Files:**
- Create: `supabase/functions/_shared/invent_steps.ts`, `supabase/functions/_shared/prompts.ts`
- Test: `supabase/functions/_shared/prompts_test.ts`

**Interfaces:**
- Consumes: 기존 도구의 `STEPS`, `LEARN`, `CRIT` 상수(그대로 옮김, `ex` 예시 문장은 제외).
- Produces:
  - `STEP_GUIDE: Record<StepId, { name: string; q: string; tips?: string[]; min: number; learn?: string[] }>`, `CRIT`
  - `systemPrompt(feature: 'invent'|'robot_chat'|'robot_code', grade: GradeGroup): string`
  - `inventUserMessage(stepId: StepId, data: InventionData): string`
  - `type InventionData` = 기존 `st`에서 `name, school, teacher, sample, sImg, img` 를 뺀 필드 (`teacher`는 화면에서도 없어짐).

- [ ] **Step 1: 테스트 작성**

```ts
Deno.test('invent system prompt forbids ghost-writing', () => {
  const p = systemPrompt('invent', 'elem');
  assertStringIncludes(p, '대신 써 주지 않');
  assertStringIncludes(p, '면담');
  assertStringIncludes(p, '초등학생');
});
Deno.test('grade groups differ', () => {
  assertNotEquals(systemPrompt('invent','elem'), systemPrompt('invent','high'));
});
Deno.test('robot prompt sends hazards to teacher', () => {
  assertStringIncludes(systemPrompt('robot_code','middle'), '강사님과 함께');
});
Deno.test('invent user message', () => {
  const m = inventUserMessage('content', { title:'화분 받침', idea:'흙이 마르면 알림', content:'① 센서…' } as InventionData);
  assertStringIncludes(m, '구조와 원리'); assertStringIncludes(m, '① 센서');
  assertStringIncludes(m, '과학 원리 이름'); // 이 단계 tips
});
Deno.test('done step checks all criteria', () => {
  const m = inventUserMessage('done', {} as InventionData);
  for (const c of ['창작 과정의 노력','창의성과 탐구성','작품 완성도','실용성과 경제성']) assertStringIncludes(m, c);
});
```

- [ ] **Step 2: 실행해 실패 확인**
- [ ] **Step 3: 구현**
  - 공통 문단: 아동 보호 지침(나이에 맞지 않는 내용·개인정보 요청 금지, 위험한 행동 안내 금지), "AI 도우미" 자기소개, 주제 밖 요청은 프로젝트로 돌려보내기, 전기·솔더링·리튬 배터리·가정용 전원 질문은 먼저 "강사님과 함께 하세요".
  - `invent`: 문장을 대신 써 주지 않는다 · 학생이 써 달라고 해도 예시는 다른 작품으로 든다 · 칭찬 한 가지 → 빠진 점 최대 3가지 → 생각해 볼 질문 1~2개 순서 · 면담 70점이라 자기 말로 설명할 수 있어야 함.
  - 학년군 문단: elem "초등학생에게 말하듯 쉬운 낱말, 짧은 문장" / middle "중학생 수준, 과학 원리 용어를 정확히" / high "고등학생 수준, 원리·실험 근거·수치를 요구".
  - `inventUserMessage`: 단계 이름·질문·도움말·권장 분량·수상작 원칙 + 학생 글(`data[stepId]`, 선행 조사면 `kw/prior/verdict`) + 맥락으로 `title`, `idea`. `sumDone`/`done`은 해당 문서 전 항목과 `CRIT`.
  - 시스템 프롬프트는 캐시되도록 고정 문자열로 만든다(학생별 값 넣지 않기).
- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: Commit** `feat(shared): invent step guide and prompts`

---

### Task 4: Anthropic 호출, 내용 검사, 대화 요약, 텔레그램

**Files:**
- Create: `supabase/functions/_shared/{anthropic,moderation,history,telegram}.ts`
- Test: `supabase/functions/_shared/{anthropic,moderation,history}_test.ts`

**Interfaces:**
- Produces:
  - `streamMessage(opts: { model: string; system: string; messages: {role:'user'|'assistant'; content:string}[]; max_tokens: number; onText: (t: string) => void; signal?: AbortSignal }): Promise<{ text: string; usage: Usage; stopped: 'end'|'max_tokens'|'aborted' }>` — `system`은 `[{type:'text', text, cache_control:{type:'ephemeral'}}]`로 보낸다. 중단돼도 그때까지의 `usage`(message_start + 마지막 message_delta)를 돌려준다.
  - `callMessage(opts 같은 모양, onText 없음): Promise<{ text: string; usage: Usage }>`
  - `moderate(text: string, model: string): Promise<{ flag: boolean; reason: string; usage: Usage }>` — Haiku에 JSON 한 줄 `{"flag":bool,"reason":"..."}`만 답하게 한다. JSON이 깨지면 `flag:false, reason:'parse_error'`로 두고 로그를 남긴다.
  - `buildHistory(summary: string | null, recent: {role, content}[], userText: string)` → 최근 10개 + 요약이 있으면 첫 user 메시지 앞에 "지난 대화 요약: …".
  - `needsSummary(total: number, summarizedUpto: number): boolean` — 요약 안 된 메시지가 20개를 넘으면 true.
  - `notifyTeacher(text: string): Promise<void>` — `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` 비밀값 사용, 실패해도 예외를 던지지 않는다.

- [ ] **Step 1: 테스트 작성** — `globalThis.fetch`를 가짜로 바꿔 SSE 바이트를 흘려 보낸다.
  - `streamMessage`가 `content_block_delta`의 글자를 순서대로 `onText`에 넘기고, `usage.input_tokens`를 `message_start`에서, `output_tokens`를 마지막 `message_delta`에서 가져오는지.
  - 중간에 `AbortController.abort()` → `stopped:'aborted'`, `usage.output_tokens`가 그때까지 받은 값. *(Review Focus 2)*
  - 요청 본문의 `system[0].cache_control.type === 'ephemeral'`, 헤더 `anthropic-version: 2023-06-01`.
  - `moderate`: 가짜 응답 `{"flag":true,"reason":"폭력"}` → `{flag:true}`, 깨진 JSON → `{flag:false, reason:'parse_error'}`.
  - `buildHistory(null, 12개, '새 질문')` → 마지막 10개 + 새 질문, 길이 11.
- [ ] **Step 2: 실패 확인** → **Step 3: 구현** → **Step 4: 통과 확인**
- [ ] **Step 5: Commit** `feat(shared): anthropic streaming, moderation, history, telegram`

---

### Task 5: `chat` 서버 함수

**Files:**
- Create: `supabase/functions/_shared/db.ts`, `supabase/functions/chat/index.ts`
- Test: `supabase/tests/chat_smoke.sh`

**Interfaces:**
- Consumes: Task 2~4의 모든 함수, Task 1의 `usage_today`, `cost_this_month`.
- Produces (화면이 쓰는 API):
  - `POST /functions/v1/chat`, 헤더 `Authorization: Bearer <학생 access token>`
  - 본문: `{ feature: 'invent', inventionId: string, stepId: StepId }` 또는 `{ feature: 'robot_chat'|'robot_code', conversationId?: string, text: string }`. 발명 노트 글은 서버가 `inventions.data`에서 읽는다(화면이 보낸 글을 믿지 않음).
  - 거절: HTTP 403 `{error:'not_active'|'no_consent'}`, 429 `{error:'daily_limit'|'outside_hours'|'budget_exceeded'|'too_long', message}`, 422 `{error:'blocked', message:'이 내용은 도와줄 수 없어요. 궁금한 점은 강사님께 물어보세요.'}`
  - 성공: `text/event-stream`, 줄마다 `data: {"type":"delta","text":"…"}` … 마지막 `data: {"type":"done","messageId":"…","conversationId":"…","remaining":{"invent":n,"robot_chat":n,"robot_code":n}}`. 끊겨도 서버는 기록을 마친다.

- [ ] **Step 1: 스모크 스크립트 작성** (`chat_smoke.sh`, 시험용 학생 `TEST-01` 토큰 사용)
  1. 정상 `robot_chat` → 200, 마지막 줄 `"type":"done"`, `messages`에 user+assistant 2행, `cost_usd > 0`
  2. `active=false`로 바꾼 뒤 → 403 `not_active` *(Review Focus 5)*
  3. `consent_on = null` → 403 `no_consent`
  4. 12,001자 → 429 `too_long`, `messages` 행 증가 없음
  5. 학생 한도 `robot_code: 0` → 429 `daily_limit`
  6. 전화번호가 든 질문 → 저장된 user `content`에 `[가림]`
  7. `curl --max-time 2`로 중간에 끊기 → 10초 뒤 assistant 행이 있고 `output_tokens > 0` *(Review Focus 2)*
  8. `invent` + `stepId:'motive'` → 200, 그 `inventions`의 `data.ai.motive`에 피드백 저장
- [ ] **Step 2: 실행해 실패 확인** (함수 없음 → 404)
- [ ] **Step 3: `chat/index.ts` 구현** — 순서: JWT로 학생 조회 → `active`/`consent_on` → `maskPII` → `gate` → `moderate`(입력; flag면 user 행 `blocked=true` + `flags` + `notifyTeacher` 후 422) → 프롬프트 조립(`invent`: `systemPrompt` + `inventUserMessage`, 로봇: `systemPrompt` + `buildHistory`) → `streamMessage`를 `ReadableStream`으로 화면에 중계 → `EdgeRuntime.waitUntil`로: 메시지 2행·비용 기록, `invent`면 `data.ai[stepId] = 피드백 텍스트`, 출력 `moderate`(flag면 `flags` direction `output` + 알림), `needsSummary`면 Haiku로 요약해 `conversations.summary` 갱신, `cost_this_month`가 처음 80%를 넘었으면 알림 + `settings.budget_alert_sent_month` 기록. 내용 검사·요약 호출의 비용은 `role='internal'`, `feature='moderation'|'summary'` 행으로 기록한다(학생 화면의 대화 목록에는 안 보임). `invent`의 user 행 `content`는 가린 뒤의 그 단계 학생 글이다.
  - CORS: `Origin`이 `https://ai.robomakers.co.kr` 또는 `http://localhost:8888`일 때만 허용.
- [ ] **Step 4: 배포** — `deploy_edge_function`(`chat`, verify_jwt true). **이대원 매니저에게** 대시보드 → Edge Functions → Secrets에 `ANTHROPIC_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` 입력을 부탁하고 완료를 기다린다.
- [ ] **Step 5: 스모크 실행 → 8개 모두 기대값**
- [ ] **Step 6: Commit** `feat(chat): edge function with gating, moderation, streaming, usage`

---

### Task 6: `admin` 서버 함수와 보관 기간 삭제

**Files:**
- Create: `supabase/functions/admin/index.ts`, `supabase/migrations/0002_purge.sql`
- Test: `supabase/tests/admin_smoke.sh`, `supabase/tests/purge_check.sql`

**Interfaces:**
- Produces: `POST /functions/v1/admin` (강사 토큰만, 아니면 403), 본문 `{action, ...}`:
  - `create_students {rows:[{code, nickname, class_name, grade_group}]}` → `[{code, pin}]` (6자리 무작위, 중복 코드는 `{code, error:'exists'}`)
  - `reset_pin {student_id}` → `{pin}` 그리고 그 학생의 모든 세션 로그아웃 *(Review Focus 5)*
  - `set_active {student_id, active}` · `set_consent {student_id, consent_on}` · `set_limits {student_id, daily_limits|null}` · `set_class_end {class_id, project_end_date}` · `update_settings {patch}` · `review_flag {flag_id}`
  - SQL `purge_expired() returns int` — `project_end_date + 6 months < 오늘(KST)`인 반 학생의 `messages`, `conversations`, `flags`, `inventions`, Storage `figures/<student_id>/` 삭제, 삭제 전에 월별 비용 합계를 `cost_archive(month, cost_usd)`에 더해 둔다. pg_cron 매일 03:00 KST.

- [ ] **Step 1: 테스트 작성** — `admin_smoke.sh`: 학생 토큰으로 호출 → 403 / `create_students` 2명 → PIN 2개, 그중 하나로 로그인 성공 / `reset_pin` 후 옛 토큰으로 `chat` → 401 또는 403. `purge_check.sql`: 종료일이 7개월 전인 반의 학생 데이터 1건씩 넣고 `select purge_expired()` → 그 학생 행 0, `cost_archive` 합계 보존, 다른 반 행은 그대로.
- [ ] **Step 2: 실패 확인** → **Step 3: 구현·배포** (`apply_migration` 0002, `deploy_edge_function` admin) → **Step 4: 통과 확인**
- [ ] **Step 5: Commit** `feat(admin): account management and retention purge`

---

### Task 7: 화면 공통과 로그인

**Files:**
- Create: `web/index.html`, `web/login.js`, `web/app.js`, `netlify.toml`
- Test: `web/tests/app.test.mjs` (node:test, `parseSSE`만)

**Interfaces:**
- Consumes: Task 5의 API 형식.
- Produces (`web/app.js`, ES module):
  - `sb` (supabase 클라이언트, URL·publishable key는 `get_project_url`/`get_publishable_keys` 값을 상수로)
  - `login(code: string, pin: string): Promise<void>`, `logout()`, `requireStudent(): Promise<{id, nickname, grade_group, role}>` (없으면 `/`로 보냄, 강사면 `/admin/`)
  - `chatStream(body: object, onDelta: (t: string) => void): Promise<{done?: DoneEvent; error?: {code: string; message: string}}>` — 끊기면 `{error:{code:'network', message:'답변이 끊겼어요. 다시 해 볼까요?'}}`
  - `parseSSE(chunk: string, carry: string): {events: object[], carry: string}`
  - `aiBanner(el)` — "AI 도우미와 대화 중입니다" 고정 띠

- [ ] **Step 1: `parseSSE` 테스트** — 이벤트가 두 청크에 걸쳐 잘려 와도 한 개로 합쳐지는지, 빈 줄·`:`로 시작하는 줄 무시.
- [ ] **Step 2: 실패 확인** (`node --test web/tests/`) → **Step 3: 구현** → **Step 4: 통과**
- [ ] **Step 5: 로그인 화면** — 학생 코드·비밀번호 두 칸, 첫 로그인 때 사용 규칙(AI임, 개인정보 쓰지 않기, 위험 작업은 강사와) 확인 후 `/invent/`(초등) 또는 메뉴(중·고등: 발명 노트 / 로봇 코딩 도우미). 틀리면 "학생 코드나 비밀번호가 맞지 않아요".
- [ ] **Step 6: `netlify.toml`** — publish `web`, 헤더 `Content-Security-Policy`에 `connect-src`로 Supabase 프로젝트 URL, `script-src`로 cdn.jsdelivr.net만.
- [ ] **Step 7: 확인** — `npx netlify-cli dev` 또는 `npx serve web`로 열어 시험 학생으로 로그인 → 메뉴가 보임.
- [ ] **Step 8: Commit** `feat(web): login and shared client`

---

### Task 8: 발명 노트 이식

**Files:**
- Create: `web/invent/index.html` (기존 `invent/index.html` 복사 후 수정)

**Interfaces:**
- Consumes: `app.js`의 `sb`, `requireStudent`, `chatStream`, `aiBanner`; Task 1의 `save_invention`, 버킷 `figures`; Task 5 `chat`의 `feature:'invent'`.

- [ ] **Step 1: 복사하고 기존 화면이 그대로 뜨는지 확인** (로그인 붙이기 전)
- [ ] **Step 2: 저장 바꾸기**
  - 시작: `requireStudent()` → 그 학생의 가장 최근 `inventions` 행을 읽어 `st`로. 없으면 `SAMPLE`을 보여 주고, 첫 입력 때 새 행 생성.
  - `name`, `school`은 `localStorage['rm-invent-private-<inventionId>']`에만 저장하고 서버 `data`에서 빼서 보낸다. 미리보기와 내보내기에서는 합쳐 쓴다.
  - 지도 교사: '작품 정보' 단계의 `f-teacher` 입력 칸과 `SAMPLE`·`BLANK`의 `teacher`를 지운다. 미리보기·`.doc`·`.html`·`.md`·글 복사의 지도 교사 칸은 빈 칸으로 남기고, 미리보기에는 빨간 '아직 비어 있어요' 대신 회색 '출력 후 손으로 적어요'를 보인다. '작품 정보' 완료 판정(`filled`)은 그대로 작품명·이름·학교만 본다.
  - `save()`는 400ms 뒤 `sb.rpc('save_invention', {p_id, p_data, p_title, p_expected: lastUpdatedAt})`. `conflict`면 저장을 멈추고 "다른 기기에서 고친 내용이 있어요. 새로 불러올까요?" 대화 상자 *(Review Focus 1)*.
  - 「새 작품 시작」은 새 행을 만든다(옛 작품은 남김).
- [ ] **Step 3: 그림** — `resize()` 결과를 `figures/<student_id>/<invention_id>/<sImg|img>.jpg`로 올리고 `st.sImg`/`st.img`에는 경로만. 미리보기·내보내기는 `createSignedUrl(path, 3600)`; `.doc`·`.html` 내보내기는 그림을 data URL로 받아 넣는다.
- [ ] **Step 4: 「AI 피드백 받기」** — 글 쓰는 단계(`sMotive, idea, search, motive, purpose, origin, content, process, effect`)와 `sumDone`, `done`에 버튼. 누르면 저장을 먼저 끝내고 `chatStream({feature:'invent', inventionId, stepId})`, 답을 버튼 아래 패널에 흘려 보여 준다. 다시 열면 `st.ai[stepId]`를 보여 준다. 남은 횟수 표시. 오류 코드는 `message`를 그대로 보여 준다. `refs`, `info` 단계에는 버튼 없음.
- [ ] **Step 5: Claude 전용 코드 제거** — `window.claude.hot`, `window.claude.use('downloads')` 대신 `<a download>` + `URL.createObjectURL`.
- [ ] **Step 6: 확인** — 시험 학생으로: 동기 단계 글 작성 → 새로고침해도 남음 → 다른 브라우저에서 같은 계정으로 열어 이어 쓰기 → 첫 브라우저에서 저장 시 충돌 안내 → 피드백 받기에 칭찬·빠진 점·질문이 나오고 문장을 대신 쓰지 않음 → `.doc` 내보내기에 이름·학교가 들어가고 지도 교사 칸은 비어 있음 → Supabase `inventions.data`에 `name`, `school`, `teacher` 키가 없음(`execute_sql`로 확인).
- [ ] **Step 7: Commit** `feat(web): invention notebook on supabase with AI feedback`

---

### Task 9: 로봇 코딩 도우미 화면

**Files:**
- Create: `web/robot/index.html`, `web/robot/robot.js`

**Interfaces:**
- Consumes: `app.js`; `conversations`, `messages` select(RLS); `chat`의 `robot_chat`/`robot_code`.

- [ ] **Step 1: 구성** — 왼쪽(폰에서는 위 서랍) 대화 목록 + 「새 대화」, 오른쪽 대화창, 아래 입력창과 모드 두 버튼 「아이디어·질문」「코드 작업」, 남은 횟수. 코드 블록(```)은 줄번호 + 복사 버튼, HTML은 이스케이프 후 그린다(마크다운 라이브러리 없이 코드 블록·줄바꿈·굵게만).
- [ ] **Step 2: 확인** — 질문 → 글자가 흘러나옴 → 새로고침 후 목록에 대화가 남음 → 코드 작업 15회 넘기면 한도 문구 → 22개 넘게 대화한 뒤 `conversations.summary`가 채워짐 → 전기 배선 질문에 "강사님과 함께" 안내가 먼저 나옴.
- [ ] **Step 3: Commit** `feat(web): robot coding helper`

---

### Task 10: 강사 화면

**Files:**
- Create: `web/admin/index.html`, `web/admin/admin.js`

**Interfaces:**
- Consumes: `admin` 함수 전 action, 강사 RLS select, `cost_this_month`.

- [ ] **Step 1: 탭 5개**
  - **학생:** 표(코드, 별명, 반, 학년군, 활성, 동의일, 오늘 사용량) + 「일괄 추가」(스프레드시트에서 `코드⇥별명⇥반⇥학년군` 붙여 넣기 → 결과 PIN 표를 복사 가능하게) + 행별 PIN 초기화·정지·동의일·한도
  - **대화:** 학생 고르기 → 발명 노트(읽기 전용 미리보기 + AI 피드백) / 로봇 대화 목록
  - **비용:** 이번 달 합계·예산 대비 막대, 학생별·기능별 표, 지난달까지 `cost_archive`
  - **차단 기록:** 목록, 「확인함」
  - **설정:** 한도·예산·이용 시간·모델 ID·반별 프로젝트 종료일
- [ ] **Step 2: 확인** — 강사로 학생 3명 일괄 생성 → 그 PIN으로 로그인 → 한 명 정지 후 그 학생 다음 요청 거절 → 비용 탭 합계가 `execute_sql`의 `cost_this_month()`와 같음.
- [ ] **Step 3: Commit** `feat(web): teacher admin`

---

### Task 11: 배포와 시범 운영 준비

**Files:**
- Create: `docs/deploy.md` (이대원 매니저용 단계 안내)

- [ ] **Step 1: `docs/deploy.md` 작성** — ① GitHub 새 저장소 `robomakers_ai`에 이 폴더 push ② 넷플라이 「Add new site → Import from Git」, publish `web` ③ 넷플라이 도메인에 `ai.robomakers.co.kr` 추가 ④ 가비아 DNS에 CNAME `ai` → `<사이트>.netlify.app.` ⑤ Supabase Auth → URL 설정에 `https://ai.robomakers.co.kr` ⑥ Anthropic 콘솔 월 사용 한도 $50 ⑦ 텔레그램 봇에 강사가 먼저 말을 걸어 `TELEGRAM_CHAT_ID` 확인.
- [ ] **Step 2: 전 과정 확인 (실제 주소에서)** — 초등·중등·고등 시험 계정 1개씩: 로그인 → 발명 노트 한 단계 피드백 → 로봇 질문 1회(중·고) → 강사 화면에 기록·비용 표시 → 23:00 이후 요청 거절 → 텔레그램으로 차단 알림 1회(일부러 부적절한 문장).
- [ ] **Step 3: 시험 계정 데이터 지우기** (`purge` 대신 SQL로 시험 학생만), 시범 학생 3명 계정 생성 → PIN을 강사에게 전달.
- [ ] **Step 4: Commit** `docs: deployment guide`
