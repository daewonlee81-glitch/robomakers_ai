# AI 답변 모델 이름 표시 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 학생·강사 화면의 AI 답변마다 실제로 답한 Claude 모델 이름을 보여 준다.

**Architecture:** `chat` Edge Function의 SSE `done` 이벤트에 `model`(호출한 모델 ID)을 더하고, 화면은 공용 함수 `modelLabel(id)`로 표시 이름을 만든다. 지난 대화는 `messages.model`을 읽는다. DB 변경 없음.

**Tech Stack:** Deno(TypeScript) Edge Function + deno test, vanilla JS + node:test, Playwright 스모크.

**Spec:** `docs/superpowers/specs/2026-12-10-model-label-design.md`

## Global Constraints

- 표시 이름 규칙: `^claude-([a-z]+)-(\d+)-(\d+)` → `Claude <Family 첫 글자 대문자> <a>.<b>` (`claude-sonnet-5-5` → `Claude Sonnet 5.5`, `claude-haiku-5-5-20261001` → `Claude Haiku 5.5`); 맞지 않으면 ID 그대로; 빈 값·null이면 표시하지 않음.
- 표시 위치: 답변 아래 오른쪽, 작은 글씨, `--muted` 색. 화면 문구는 모델 이름만(설명 문구 없음).
- `done` 이벤트의 기존 필드(`type`, `messageId`, `conversationId`, `remaining`)는 그대로, `model` 추가만.
- 이름은 `textContent`로 넣는다(마크업 주입 금지). CSP 그대로(인라인 스크립트·스타일 금지).
- DB·RLS·migrations 변경 없음. `messages`에는 이미 `model` 열이 있다.
- 발명 노트의 저장된 「지난 피드백」(`inventions.ai`, 글만 저장)에는 모델 이름을 표시하지 않는다(형식 유지).

## Review Focus

1. 예산 100%로 발명 노트가 Haiku로 바뀐 경우 — `done.model`이 Haiku ID, 화면은 `Claude Haiku 5.5`.
2. 스트림이 오류로 끝난 경우(`error` 이벤트) — 모델 이름을 표시하지 않음.
3. 로봇 도우미에서 지난 대화를 다시 열었을 때 — 각 답변에 `messages.model` 기준 이름, `model`이 null인 예전 행은 표시 없음.
4. 모델 ID가 예상 꼴이 아닐 때(설정 탭에서 다른 ID 입력) — ID 그대로 표시.

---

### Task 1: 서버 `done.model` + 공용 `modelLabel`

**Files:**
- Modify: `supabase/functions/chat/handler.ts` (`send({ type: 'done', ... })` 부분)
- Test: `supabase/functions/chat/handler_test.ts`
- Create: `web/model_label.js`
- Test: `web/tests/model_label.test.mjs`

**Interfaces:**
- Produces: SSE `done` 이벤트에 `model: string`(이 요청에서 `streamMessage`에 넘긴 모델 ID, 예산 전환 반영). `export function modelLabel(id: string | null | undefined): string` (빈 문자열 = 표시 안 함).

- [ ] **Step 1: 실패하는 테스트**
  - deno: 기존 성공 스트림 테스트(예: `handler_test.ts:230` 부근)에 `assertEquals(done.model, <그 테스트의 설정 모델 ID>)`; 예산 100% 발명 노트 테스트(있으면 그 테스트, 없으면 새로)에서 `done.model === settings.models.haiku`.
  - node `model_label.test.mjs`: `claude-sonnet-5-5→Claude Sonnet 5.5`, `claude-haiku-5-5-20261001→Claude Haiku 5.5`, `claude-opus-5-5→Claude Opus 5.5`, `gpt-x→gpt-x`, `''→''`, `null→''`, `undefined→''`.
- [ ] **Step 2:** `cd supabase/functions && deno test chat/` 와 `cd web && node --test tests/model_label.test.mjs` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** deno 전체(`cd supabase/functions && deno test`)와 `cd web && npm test` PASS.
- [ ] **Step 5: Commit** `feat(chat): report answering model in done event; modelLabel helper`

### Task 2: 화면 표시 (발명 노트, 로봇 도우미, 강사 대화 탭)

**Files:**
- Modify: `web/invent/invent.js`, `web/invent/invent.css`, `web/robot/robot.js` (+ `render.js`/`state.js` 필요 시), `web/robot/robot.css`, `web/admin/admin.js`, `web/admin/admin.css`
- Test: 스모크 `web/tests/smoke/{invent,robot,admin}_smoke.mjs` (+ stub)

**Interfaces:**
- Consumes: `done.model`, `modelLabel` (Task 1), `messages.model`.

- [ ] **Step 1: 스모크에 실패하는 검사**
  - invent: stub 스트림의 `done`에 `model:'claude-sonnet-5-5'` → 새 피드백 아래 `Claude Sonnet 5.5`; `error`로 끝나면 이름 없음; 「지난 피드백」에는 이름 없음.
  - robot: 새 답변 아래 `done.model` 이름; 지난 대화 불러오기 stub 행 `{role:'assistant', model:'claude-haiku-5-5'}` → `Claude Haiku 5.5`, `model:null` 행은 표시 없음.
  - admin 대화 탭: assistant 행 `model:'claude-sonnet-5-5'` → `Claude Sonnet 5.5`; 이상한 ID → 그대로.
  - CSP 오류 0.
- [ ] **Step 2:** 해당 스모크 실행 → 새 검사 FAIL.
- [ ] **Step 3:** 구현 — 지난 대화 쿼리 select에 `model` 추가(robot `robot.js:112`, admin 대화 탭 `admin.js:417` 부근). 표시 요소 클래스 `ai-model`.
- [ ] **Step 4:** `cd web && npm test` + 스모크 4개 PASS. 스크린샷 `/tmp/model-invent.png`, `/tmp/model-robot.png`.
- [ ] **Step 5: Commit** `feat(web): show answering Claude model under AI replies`
