# 학생 한 명 추가 + 로고·색상 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 강사가 학생을 한 명씩 칸만 채워 추가하고(로그인 카드 인쇄까지), 모든 화면에 학원 로고와 로고 색(흰 바탕 + `#2E6ABF`)을 입힌다.

**Architecture:** 화면(web/)만 바꾼다. 서버는 그대로: 학생 만들기는 기존 admin 함수 `create_students`(rows 1개) 후 `set_consent`. 순수 함수는 `web/admin/model.js`에 두고 node 테스트, 화면은 기존 Playwright 스모크로 확인.

**Tech Stack:** vanilla JS ES modules, CSS custom properties, node:test, Playwright 스모크(`web/tests/smoke/`), Python Pillow(로고 처리 1회).

**Spec:** `docs/superpowers/specs/2026-12-10-student-add-and-branding-design.md`

## Global Constraints

- 서버(supabase/) 변경 없음. 기존 admin 액션만: `create_students {rows:[{code,nickname,class_name,grade_group}]}` → `[{code,pin?,error?}]`, `set_consent {student_id, consent_on:'YYYY-MM-DD'|null}`.
- CSP(`netlify.toml`) 그대로: 인라인 `<script>`·`style=""`·`on*=` 속성 금지. 이미지는 `'self'`.
- 색: `--brand #2E6ABF`, `--brand-ink #1F4E99`(흰 바탕 글자·링크), `--bg #F5F8FD`, `--card #FFFFFF`, `--ink #1A2333`, `--muted #5A6578`, `--line #D9E3F2`, `--err #D93A2F`, `--on-brand #FFFFFF`. `color-scheme: light` 고정, `light-dark()` 쓰지 않음. 예전 색 `#2346d8 #ffcf33 #e8443a #11142a #1b2040` 및 `--cobalt --sun --coral` 이름은 web/ 어디에도 남지 않는다.
- 로고 파일: `web/assets/logo.png`(투명 배경, 여백 잘라냄), 파비콘 `web/assets/favicon.png`(64×64). 화면 머리 로고 높이 40px, `alt="로보메이커스"`.
- 학년 버튼 9개, 이 순서·글자 그대로: `초4 초5 초6 중1 중2 중3 고1 고2 고3`. 초→`elem`, 중→`middle`, 고→`high`.
- 코드 규칙(기존): `/^[A-Z0-9-]{3,20}$/`, 입력은 대문자로 바꿈. 별명 필수·30자 이하, 반 50자 이하(비워도 됨).
- 로그인 카드 주소: `https://ai.robomakers.co.kr`.
- 학생 화면에 보이는 문구는 한국어, 초등 4학년이 읽을 수 있게.

## Review Focus

1. 같은 코드가 이미 있을 때(`error:'exists'`) — 만들지 않고 코드 칸 옆에 「이미 있는 코드예요」, 동의일 저장 시도 없음, 입력값 유지.
2. `create_students`는 성공했는데 `set_consent`가 실패 — PIN은 반드시 보여 주고(다시 볼 수 없으므로), 「동의일을 저장하지 못했어요. 학생 표의 동의일 버튼으로 다시 저장해 주세요」.
3. 「만들기」 두 번 누르기 — 요청은 한 번만(버튼 잠금).
4. 학생이 0명이거나 번호 없는 코드만 있을 때 다음 코드 제안 — `RM27-01`.
5. 붙여넣기에서 반 이름에 띄어쓰기(`RM27-03 바나나 월요일 A반 초5`) — 반은 `월요일 A반`, 학년군 `elem`.

---

### Task 1: 로고 파일과 새 색상(모든 화면)

**Files:**
- Create: `tools/make_logo.py`, `web/assets/logo-source.png`(원본 복사: `/mnt/user-data/uploads/342e3c2e-image.png`), `web/assets/logo.png`, `web/assets/favicon.png`
- Modify: `web/styles.css`, `web/banner.css`, `web/invent/invent.css`, `web/robot/robot.css`, `web/admin/admin.css`, `web/index.html`, `web/invent/index.html`, `web/robot/index.html`, `web/admin/index.html`
- Test: `web/tests/theme.test.mjs`

**Interfaces:**
- Produces: `/assets/logo.png`, `/assets/favicon.png`; CSS 변수 이름(Global Constraints); 머리 로고 `<img class="logo">`.

- [ ] **Step 1: 실패하는 테스트** `web/tests/theme.test.mjs`
  - `old palette gone`: web/ 아래 모든 .css/.html/.js에 `#2346d8`, `#ffcf33`, `#e8443a`, `#11142a`, `#1b2040`, `--cobalt`, `--sun`, `--coral`, `light-dark(` 가 없다(대소문자 무시, tests/ 제외).
  - `brand vars`: `web/styles.css`에 `--brand: #2E6ABF`와 `color-scheme: light`.
  - `logo on every page`: 네 index.html 각각에 `<img` + `src="/assets/logo.png"` + `alt="로보메이커스"`, 그리고 `rel="icon"` + `href="/assets/favicon.png"`.
  - `logo files`: `web/assets/logo.png`, `favicon.png` 존재, PNG 시그니처.
- [ ] **Step 2:** `cd web && node --test tests/theme.test.mjs` → FAIL.
- [ ] **Step 3: `tools/make_logo.py SRC OUTDIR`** — 테두리에서 시작해 거의 흰색(세 채널 ≥ 235)으로 이어진 픽셀만 투명하게(flood fill; 로봇 얼굴 안쪽 흰색은 유지), 남은 영역 경계로 잘라 `logo.png`, 64×64로 줄인 `favicon.png`(정사각 투명 여백). `python3 -I tools/make_logo.py web/assets/logo-source.png web/assets`로 생성.
- [ ] **Step 4: 색 교체** — 모든 CSS의 하드코딩 색과 예전 변수를 Global Constraints 변수로. 강조(주 버튼, 선택 탭, 진행 막대)는 `--brand` 바탕 + `--on-brand` 글자; 흰 바탕 위 파란 글자·링크는 `--brand-ink`. 경고/오류는 `--err`. 다크 모드 규칙 제거.
- [ ] **Step 5: 머리 로고** — 네 화면 머리에 로고 `<img src="/assets/logo.png" alt="로보메이커스" class="logo" width="40" height="40">`를 제목 왼쪽에, `<link rel="icon" href="/assets/favicon.png">`. 로그인 화면은 제목 위 가운데 64px.
- [ ] **Step 6:** `cd web && npm test` 전부 PASS; 스모크 4개(`node web/tests/smoke/*_smoke.mjs`) PASS, CSP 오류 없음. 각 화면 스크린샷 1장씩 `/tmp/brand-*.png`로 저장해 보고에 경로 적기.
- [ ] **Step 7: Commit** `feat(web): RoboMakers logo and logo-blue light theme`

### Task 2: 학생 입력 순수 함수

**Files:**
- Modify: `web/admin/model.js`
- Test: `web/tests/admin.test.mjs`(추가)

**Interfaces:**
- Produces:
  - `GRADE_BUTTONS: readonly string[]` = Global Constraints의 9개.
  - `parseGrade(s: string): 'elem'|'middle'|'high'|null` — 기존 값(`초등/중등/고등/elem/middle/high`)에 더해 `초4`·`중2`·`고1`(학년 숫자·`학년`·`등` 붙어도: `초등4`, `중2학년`), `4학년`처럼 학교급 없는 `1~6학년` → `elem`.
  - `parseRows(text)` — 구분: 줄에 탭 있으면 탭, 아니면 쉼표 있으면 쉼표, 아니면 띄어쓰기. 띄어쓰기일 때 칸이 4개보다 많으면 첫 칸=코드, 둘째=별명, 마지막=학년, 사이를 띄어쓰기로 이은 것=반. 칸 3개이고 마지막이 학년으로 읽히면 반은 빈칸. 나머지 동작·오류 문구는 그대로.
  - `nextCode(codes: string[]): string` — `^(.*?)(\d+)$`에 맞는 코드 중 숫자가 가장 큰 것의 접두 + (숫자+1)을 원래 자릿수로 0 채움(`RM27-09`→`RM27-10`, `RM27-99`→`RM27-100`). 맞는 것이 없으면 `RM27-01`.
  - `validateStudent({code, nickname, class_name, grade_group}): {code?:string, nickname?:string, class_name?:string, grade?:string}` — 칸별 오류 문구(없으면 `{}`): 코드 `코드는 영문 대문자·숫자·-로 3~20자예요`, 별명 빈칸 `별명을 적어 주세요` / 30자 초과 `별명은 30자까지예요`, 반 `반 이름은 50자까지예요`, 학년 없음 `학년을 골라 주세요`.
  - `kstDateString(now = new Date()): string` — KST 날짜 `YYYY-MM-DD`.

- [ ] **Step 1: 실패하는 테스트** (각 이름 그대로)
  - `parseGrade new forms`: `초4→elem, 초등4→elem, 중2→middle, 중2학년→middle, 고1→high, 4학년→elem, 6학년→elem, 7학년→null, 중→middle, 대학→null`, 기존 `초등/중등/고등/elem` 유지.
  - `parseRows spaces`: `'TEST1 승훈킹 4반 4학년'` → 오류 없음, `{code:'TEST1', nickname:'승훈킹', class_name:'4반', grade_group:'elem'}`; `'RM27-03 바나나 월요일 A반 초5'` → class `월요일 A반`, elem; `'rm27-04 키위 중1'` → code `RM27-04`, class `''`, middle; 탭·쉼표 줄은 예전과 같음.
  - `nextCode`: `[]→RM27-01`, `['RM27-01','RM27-09','TEST1']→RM27-10`, `['RM27-99']→RM27-100`, `['ABC']→RM27-01`.
  - `validateStudent`: 정상 → `{}`; `code:'a b'` → code 오류; `nickname:''` → `별명을 적어 주세요`; `grade_group:null` → `학년을 골라 주세요`.
  - `kstDateString`: `new Date('2026-12-10T15:30:00Z')` → `2026-12-11`; `new Date('2026-12-10T14:59:00Z')` → `2026-12-10`.
- [ ] **Step 2:** `cd web && node --test tests/admin.test.mjs` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `cd web && npm test` → 전부 PASS.
- [ ] **Step 5: Commit** `feat(admin): tolerant student parsing, next code, per-field validation`

### Task 3: 「학생 추가」 카드 + 로그인 카드 인쇄

**Files:**
- Modify: `web/admin/index.html`, `web/admin/admin.js`, `web/admin/admin.css`
- Test: `web/tests/smoke/admin_smoke.mjs`(추가 검사), `web/tests/smoke/admin_stub_app.js`(필요 시)

**Interfaces:**
- Consumes: Task 2의 `GRADE_BUTTONS, parseGrade, nextCode, validateStudent, kstDateString`; 기존 `act`, `api`, `loadStudents`, `students`, `classes`, `copyText`, `h`, `say`; Task 1의 `/assets/logo.png`.

화면(학생 탭 맨 위, 기본으로 보임):
```
[ 학생 추가 ]
코드    [RM27-02]        ← nextCode(학생 코드들), 고칠 수 있음, 입력 시 대문자
별명    [        ]
반      [4반      ▾]     ← <input list> + <datalist>(classes 이름)
학년    (초4)(초5)(초6)(중1)(중2)(중3)(고1)(고2)(고3)   ← 하나만 눌림(aria-pressed)
☑ 보호자 동의서 받음 (오늘 날짜로 저장)
                                   [만들기]
```
결과(만든 뒤 같은 카드 안): 코드·PIN 크게(`.pin`), 「PIN은 지금 한 번만 보여요」, [복사](`코드 TAB PIN`), [로그인 카드 인쇄], [다음 학생 추가](폼 비우고 다음 코드·같은 반·같은 학년 유지 → 별명 칸 포커스).
로그인 카드(인쇄 전용 `#printCard`, 화면에서는 숨김): 로고, 「로보메이커스 AI 도우미」, 접속 주소, 코드, 별명, PIN, 「PIN은 다른 사람에게 알려 주지 마세요」. `@media print`에서 카드만 보이고 나머지는 숨김; 버튼은 `window.print()`.
기존 「일괄 추가」 버튼 글자 → 「여러 명 붙여넣기」(기본 접힘 그대로), 빈 표 안내 → 「아직 학생이 없어요. 위 「학생 추가」로 만들어 보세요.」, 붙여넣기 안내문에 「띄어쓰기로 나눠도 되고, 학년은 초5·중2처럼 적어도 돼요」 추가.

- [ ] **Step 1: 스모크에 실패하는 검사 추가** (stub admin 함수 사용)
  - 학생 탭 열면 코드 칸 값 = stub 학생들의 `nextCode`.
  - 별명 비우고 만들기 → 별명 칸 옆 `별명을 적어 주세요`, 요청 0건.
  - 별명 `시험`, 반 `시험반`, `중2` 누르고 만들기 → `create_students` 1건 body `{rows:[{code, nickname:'시험', class_name:'시험반', grade_group:'middle'}]}`, 이어서 `set_consent` 1건 `consent_on` = 오늘(KST); PIN이 결과에 보임.
  - 만들기 빠르게 두 번 클릭 → `create_students` 1건.
  - stub이 `[{code, error:'exists'}]` → `이미 있는 코드예요` 코드 칸 옆, `set_consent` 0건, 입력값 유지.
  - stub `set_consent` 500 → PIN 보임 + `동의일을 저장하지 못했어요` 문구.
  - 동의서 체크 해제 후 만들기 → `set_consent` 0건.
  - 「다음 학생 추가」 → 코드 칸 = 다음 번호, 반·학년 유지, 별명 빈칸·포커스.
  - `page.emulateMedia({media:'print'})`에서 `#printCard` 보이고 학생 표 숨김; 카드에 코드·PIN·`https://ai.robomakers.co.kr`.
  - CSP 오류 0.
- [ ] **Step 2:** `node web/tests/smoke/admin_smoke.mjs` → 새 검사 FAIL.
- [ ] **Step 3:** 구현(인라인 스크립트/스타일 없이, 이벤트는 admin.js에서).
- [ ] **Step 4:** `cd web && npm test` PASS, 스모크 4개 PASS. 학생 추가 카드·결과·인쇄 미리보기(`emulateMedia print`) 스크린샷 `/tmp/add-*.png`.
- [ ] **Step 5: Commit** `feat(admin): one-student add card with login card printing`
