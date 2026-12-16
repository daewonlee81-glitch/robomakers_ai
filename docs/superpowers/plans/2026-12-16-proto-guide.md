# 시제품 가이드 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 로그인한 학생이 `/proto/`에서 깃허브 자료 찾기 → 부품 비교 → 납땜 → 전원 안전을 학년군에 맞는 안전 범위로 따라가고, 확인 목록과 비교표가 브라우저에 남게 한다.

**Architecture:** 정적 HTML 안내(4장) + 순수 함수 모듈 `web/proto/model.js`(확인 목록, 저장, 비교표 글) + DOM 연결 `proto.js`. 서버 변경 없음. 1·2장 AI 버튼은 `/robot/?q=…`로 질문 머리말을 넘긴다.

**Tech Stack:** 바닐라 ES 모듈, node:test, Playwright 스모크(기존 패턴), Netlify 정적 배포.

**Spec:** `docs/superpowers/specs/2026-12-16-proto-guide-design.md`

## Global Constraints
- CSP: 인라인 `style` 속성·인라인 스크립트 금지 → 모든 모양은 `proto.css`, 스크립트는 모듈 파일.
- 초등(`grade_group` 이 'middle'·'high' 가 아니면 모두 초등 취급): 납땜·전원은 학원에서 강사님과만, 3·4장 확인 목록에 "강사님 확인" 항목, 리튬 배터리 사용 안 함, AI 버튼 대신 "궁금한 점은 강사님께".
- 중·고등: 집에서도 가능 — 보호자에게 알리고 보호자가 있을 때, 처음은 학원에서 강사님과 연습.
- 저장 키 `rm-proto-<학생 id>`, 이름·학교 같은 개인정보는 저장하지 않음, 저장소 오류는 조용히 무시.
- 학생이 쓴 글은 `textContent`/`value` 로만 화면에 넣는다.
- 화면 문구는 초등 고학년이 읽을 수 있는 말투.

## Review Focus
1. 망가진 저장값(JSON 아님, 배열, 키 누락) → 빈 상태로 시작, 오류 없음.
2. 저장소 막힘(getItem/setItem throw) → 화면은 그대로 쓰이고 저장만 안 됨.
3. `grade_group` 이 null/알 수 없음 → 초등 규칙(가장 안전).
4. 비교표 칸에 `<img onerror>` 같은 글 → 글자 그대로 보임.
5. 비교표 칸 길이 → 칸마다 60자, 고른 이유 200자에서 자름.

---

### Task 1: 순수 모듈 `web/proto/model.js`

**Files:** Create `web/proto/model.js`; Test `web/tests/proto.test.mjs`

**Interfaces — Produces:**
- `CHAPTERS: {id:'git'|'parts'|'solder'|'power', no:number, title:string, ai:boolean}[]` (ai: git·parts 만 true)
- `isOlder(grade): boolean` — 'middle'|'high' 만 true
- `checksFor(chId, grade): {id:string, text:string}[]` — 항목 `only:'elem'|'older'` 는 학년군에 맞을 때만
- `progress(state, grade): Record<chId, {done:number, total:number}>`
- `CMP_ROWS: {id, label}[]` = volt 동작 전압, amp 소비 전류, sig 신호 방식, size 크기·무게, price 값·구하기, lib 예제·라이브러리
- `CELL_MAX = 60`, `WHY_MAX = 200`, `CANDS = 3`
- `emptyState(): {checks:{}, cmp:{names:['','',''], rows:{<rowId>:['','','']}, why:''}}`
- `normalize(raw): State` — 어떤 값이 와도 위 모양, 문자열 자르기
- `storeKey(id) = 'rm-proto-' + id`; `loadState(storage, id): State`; `saveState(storage, id, state): boolean`
- `cmpToText(cmp): string` — 이름이 있는 후보만, 각 행 `라벨: A / B`, 끝에 `고른 이유: …`; 후보가 없으면 ''
- `askUrl(chId): string` — `/robot/?q=` + encodeURIComponent(`[시제품 가이드 · ${no}장 ${title}] `)

- [ ] Step 1: 테스트 작성 — isOlder(null/'elem'/'x')=false, middle/high=true; checksFor('solder','elem') 에 "강사님" 항목 있고 'high' 에는 없음; progress 계산; normalize(망가진 값 4종) = emptyState 모양; 61자 칸 → 60자; loadState 가 throw 하는 storage 에서 emptyState; saveState 가 throw → false; cmpToText 빈 후보 생략; askUrl('git') 디코드 결과 `[시제품 가이드 · 1장 자료 찾기] `.
- [ ] Step 2: `node --test web/tests/proto.test.mjs` → FAIL (모듈 없음)
- [ ] Step 3: 구현
- [ ] Step 4: 같은 명령 → PASS
- [ ] Step 5: 커밋

### Task 2: 화면 `/proto/`

**Files:** Create `web/proto/index.html`, `web/proto/proto.css`, `web/proto/proto.js`; Test `web/tests/smoke/proto_smoke.mjs`, `web/tests/smoke/proto_stub_app.js`

**Interfaces — Consumes:** Task 1 전부; `requireStudent()`, `logout()` from `/app.js`.

- 머리: 로고, h1 「시제품 가이드」 small 「발명 아이디어를 움직이는 시제품으로」, 버튼 발명 노트 / 로봇 코딩 도우미(중·고등만) / 작품 제출 / 나가기.
- 학년군 안내 상자 `#scope` (초등·중고등 문구 다름), 장 목차 `#toc`(장마다 `n/m` 진행).
- 4장 `<section id="ch-git|ch-parts|ch-solder|ch-power">`: 본문(정적), 확인 목록 `ul.checks` 는 checksFor 로 그림, "발명 노트에 적어요" 안내 + `/invent/` 링크, `ai` 장은 AI 버튼(`a.ask`, 초등은 숨기고 `.ask-teacher` 문구).
- 2장 비교표: 후보 3열 × CMP_ROWS 입력칸(maxlength 60) + 고른 이유(maxlength 200) + "노트용으로 복사"(클립보드, 실패 시 "복사 안 됨").
- 3장 SVG 4개: 좋은 납땜(원뿔), 냉납(회색·울퉁불퉁), 뭉침(공), 브리지(옆 핀과 이어짐).
- 입력·체크가 바뀌면 saveState, 목차 진행 다시 그림.

- [ ] Step 1: 스모크 작성 — 중등: AI 버튼 2개, 링크 href 가 askUrl; 체크 → 새로고침 뒤 유지; 비교표에 `<img src=x onerror=window.__pwn=1>` 입력 → 새로고침 뒤 value 그대로, `__pwn` 없음; CSP 오류 0. 초등(grade null): `.ask` 0개, `.ask-teacher` 보임, 3장 목록에 "강사님" 항목, 로봇 버튼 숨김. 저장소 throw(addInitScript 로 Storage.prototype.setItem throw) → 체크해도 오류 없음.
- [ ] Step 2: 실행 → FAIL
- [ ] Step 3: 구현
- [ ] Step 4: 실행 → 모두 PASS, 스크린샷 확인
- [ ] Step 5: 커밋

### Task 3: 들어가는 길 + 로봇 질문 머리말

**Files:** Modify `web/index.html`(메뉴), `web/invent/index.html`, `web/robot/index.html`, `web/submit/index.html`(머리 버튼), `web/robot/render.js`(+ `queryPrefill`), `web/robot/robot.js`(init 에서 채움); Test `web/tests/robot.test.mjs`, `web/tests/smoke/robot_smoke.mjs`

**Interfaces — Produces:** `queryPrefill(search: string): string` — `q` 값, 앞 공백만 정리, 200자에서 자름, 없으면 ''.

- [ ] Step 1: 테스트 — queryPrefill('?q=%5B%EC%8B%9C%5D%20') = '[시] '(뒤 공백 유지), 300자 → 200자, '' → ''; 스모크: `/robot/?q=abc` 열면 입력칸 'abc', 보내기 버튼 활성.
- [ ] Step 2: FAIL 확인 → Step 3 구현 → Step 4 `npm test` + 전체 스모크 PASS
- [ ] Step 5: 커밋, `git push origin feat/robomakers-ai:main`, 배포 후 `https://ai.robomakers.co.kr/proto/` 200 확인
