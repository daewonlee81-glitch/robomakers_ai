# 작품 제출 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 학생이 작품 파일을 자기 비공개 제출함에 올리고, 강사가 「제출물」 탭에서 받거나 지울 수 있게 한다.

**Architecture:** Supabase 비공개 버킷 `submissions` + 표 `public.submissions`(원래 이름·크기·메모). 학생은 브라우저에서 supabase-js로 직접 올리고/받고/지우며 RLS·Storage 정책이 본인 폴더만 허용한다. 강사는 같은 방식으로 전체를 읽고 지운다. 보관 기한 정리는 기존 `purge_expired`(표 행) + admin `purge_storage`(저장소 파일)를 확장한다.

**Tech Stack:** Postgres migration(로컬 mock으로 SQL 검사), Deno Edge Function(admin) + deno test, vanilla JS + Playwright 스모크.

**Spec:** `docs/superpowers/specs/2026-12-11-submissions-design.md`

## Global Constraints

- 확장자(소문자, 이것만): `hwp hwpx pdf docx pptx jpg jpeg png py ino llsp3 sb3`.
- 한 파일 최대 20MB = `20971520` 바이트. 학생당 최대 20개. 메모 0~100자. 원래 파일 이름 1~200자.
- 저장 경로: `<student_id>/<uuid>.<ext>` (버킷 `submissions`, 비공개, `file_size_limit 20971520`, `allowed_mime_types` null).
- 올리기 허용 조건: 활성 학생(`public.is_active_student()`, 세션 연결 포함) **그리고** `students.consent_on is not null`. 강사(`public.is_teacher()`)는 전체 읽기·지우기만.
- 받기는 서명 URL(유효 60초) + `download: <원래 파일 이름>`(첨부로 받기). 파일은 AI에 보내지 않는다.
- CSP(`netlify.toml`) 그대로: 인라인 스크립트·스타일·on* 금지. 파일 이름·메모는 `textContent`로만.
- 학생 문구는 한국어, 초등 4학년이 읽을 수 있게. 오류 문구(그대로): 형식 `이 파일 형식은 올릴 수 없어요`, 크기 `20MB보다 큰 파일은 올릴 수 없어요`, 개수 `파일은 20개까지 올릴 수 있어요. 필요 없는 파일을 지워 주세요`, 동의 `보호자 동의서를 받은 뒤에 올릴 수 있어요. 강사님께 말씀해 주세요`.
- 기존 migration 0001~0003은 고치지 않는다; 새 파일 `supabase/migrations/0004_submissions.sql`.

## Review Focus

1. 학생 A가 학생 B 경로(`<B id>/…`)로 올리기·읽기·지우기·표 행 넣기 → 모두 거부.
2. 동의일 없는 학생·비활성 학생·세션이 취소된 토큰 → 올리기 거부(표·저장소 둘 다).
3. 21번째 파일 → 거부되고 이미 올라간 저장소 파일은 지워져 남지 않음(화면에서 정리).
4. 한글·띄어쓰기·괄호가 든 파일 이름(`발명 설명서(최종).hwp`) → 저장 경로는 uuid라 문제없고, 받을 때 원래 이름 그대로.
5. 학생 삭제·보관 기한 정리 → 표 행과 `submissions/<id>/` 파일 모두 사라짐.

---

### Task 1: DB — 버킷·표·정책·정리 확장 (migration 0004)

**Files:**
- Create: `supabase/migrations/0004_submissions.sql`
- Modify: `supabase/tests/local_mock.sql`(필요 시 storage 흉내 보강), `supabase/tests/rls_check.sql` 또는 새 `supabase/tests/submissions_check.sql`, `supabase/tests/purge_check.sql`

**Interfaces:**
- Produces: 버킷 `submissions`; 표 `public.submissions(id uuid pk default gen_random_uuid(), student_id uuid not null references public.students(id) on delete cascade, path text not null unique, file_name text not null, ext text not null, size_bytes integer not null, memo text not null default '', created_at timestamptz not null default now())` + 위 제약(check). 함수 `public.can_submit() returns boolean`(활성+세션+동의일). 트리거: 학생당 20개 초과 insert 거부(`errcode P0001`, 메시지 `too_many`). RLS: 학생 select/insert/delete 본인 행(insert는 `can_submit()`이고 `path`가 `student_id::text || '/'`로 시작하고 확장자 일치), 강사 select/delete 전체. Storage 정책(bucket `submissions`): 학생 insert(`can_submit()`, 첫 폴더 = `auth.uid()`, 이름이 `^[0-9a-f-]{36}/[0-9a-f-]{36}\.(확장자들)$`), 학생 select/delete 본인 폴더(활성), 강사 select/delete 전체. update 정책 없음.
- `purge_expired()`: 대상 학생의 `public.submissions` 행 삭제, `storage.objects`에 `submissions/<id>/` 파일이 있으면 purge_queue 대상에 포함(기존 figures 조건과 같은 방식). 함수 본문 재정의(`create or replace`).

- [ ] **Step 1: 실패하는 SQL 검사** — `submissions_check.sql`(rls_check와 같은 틀, 한 트랜잭션, ROLLBACK, 실패 시 `FAIL n`): Review Focus 1·2·3(트리거 거부)·제약(확장자 `exe` 거부, 20971521바이트 거부, 메모 101자 거부)·강사 전체 읽기/지우기·update 불가. `purge_check.sql`에 보관 기한 지난 학생의 submissions 행 삭제 + `submissions/<id>/x.pdf` 객체가 있으면 purge_queue에 들어가는 검사 추가.
- [ ] **Step 2:** 로컬 Postgres(`/usr/lib/postgresql/16`)로 `local_mock.sql + 0001 + 0002 + 0003 + submissions_check.sql` 실행 → FAIL(표 없음).
- [ ] **Step 3:** 0004 작성.
- [ ] **Step 4:** `local_mock + 0001..0004 + rls_check`, `+ purge_check`, `+ submissions_check` 모두 `ALL … PASSED`.
- [ ] **Step 5: Commit** `feat(db): submissions bucket, table, policies and purge`

(운영 적용은 이 계획 밖: 컨트롤러가 매니저 승인 후 적용.)

### Task 2: admin 함수 — 정리 시 제출 파일도 삭제

**Files:**
- Modify: `supabase/functions/_shared/admin_db.ts`, `supabase/functions/admin/handler.ts`
- Test: `supabase/functions/admin/handler_test.ts`, `supabase/functions/_shared/admin_db.ts`의 테스트(있으면)

**Interfaces:**
- Produces: `AdminDb.listObjects(bucket: 'figures'|'submissions', prefix: string)`, `AdminDb.removeObjects(bucket, paths)` (기존 `listFigures`/`removeFigures`는 이것으로 대체하거나 감쌈). `purge_storage`가 각 학생에 대해 `figures/<id>/…`(깊이 2)와 `submissions/<id>/…`(깊이 0, 파일만) 모두 지우고 응답 `{ students, removed }`의 removed는 합계.
- [ ] **Step 1: 실패하는 테스트** — purge_storage가 두 버킷 모두에서 해당 학생 파일을 지움; submissions만 있는 학생도 처리; 한 버킷 삭제 실패 시 dequeue하지 않음(다음에 다시 시도).
- [ ] **Step 2:** `cd supabase/functions && deno test -A admin/` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `deno test -A` 전체 PASS.
- [ ] **Step 5: Commit** `feat(admin): purge_storage also clears submissions`

### Task 3: 학생 「작품 제출」 화면

**Files:**
- Create: `web/submit/index.html`, `web/submit/submit.js`, `web/submit/submit.css`, `web/submit/model.js`
- Modify: `web/invent/index.html`, `web/robot/index.html`(머리에 `<a class="btn" href="/submit/">작품 제출</a>`), 필요 시 `web/app.js`
- Test: `web/tests/submit.test.mjs`, `web/tests/smoke/submit_smoke.mjs`(+ `submit_stub_app.js`), invent·robot 스모크에 버튼 검사

**Interfaces:**
- `web/submit/model.js`: `ALLOWED_EXT`(Global Constraints 순서), `MAX_BYTES = 20971520`, `MAX_FILES = 20`, `extOf(name): string`(소문자, 점 없으면 ''), `checkFile({name,size}, count): string`(오류 문구 또는 ''), `formatSize(bytes): string`(`1.2MB`, `340KB`), `formatDate(iso): string`(`12월 11일`, KST).
- 화면: requireStudent → 동의일 없으면 동의 문구만 보이고 올리기 잠금. 올리기: `checkFile` → `storage.upload(path,{upsert:false, contentType})` → 표 insert → 실패 시 방금 올린 객체 remove 후 오류 문구(`too_many` → 개수 문구). 업로드 중 버튼 잠금·「올리는 중…」. 목록은 최신순. 받기: `createSignedUrl(path, 60, {download: file_name})` 후 이동. 지우기: `confirm` 대신 화면 안 확인(「정말 지울까요? 되살릴 수 없어요」 [지우기] [취소]) → 저장소 remove → 표 delete. 「← 돌아가기」(초등은 `/invent/`, 그 외 `/`).
- [ ] **Step 1: 실패하는 테스트** — node: `extOf('발명 설명서(최종).HWP')==='hwp'`, `checkFile({name:'a.exe',size:1},0)`=형식 문구, `({name:'a.pdf',size:20971521},0)`=크기 문구, `({name:'a.pdf',size:1},20)`=개수 문구, 정상 `''`; `formatSize(1258291)==='1.2MB'`, `formatSize(348160)==='340KB'`; `formatDate('2026-12-10T15:30:00Z')==='12월 11일'`. 스모크(stub storage·표): 목록 표시(이름·메모 textContent; 이름 `<img src=x onerror=…>`가 글자로), 정상 올리기 → upload 1회 + insert 1회 + 목록에 추가, `exe` 선택 → 요청 0회 + 형식 문구, insert가 `too_many` → 개수 문구 + 방금 경로 remove 1회, 올리기 두 번 클릭 → upload 1회, 동의일 없음 → 올리기 잠금 + 동의 문구, 받기 → createSignedUrl(path,60,{download:원래이름}), 지우기 → 확인 후 remove + delete, 취소 → 요청 0, CSP 오류 0. invent·robot 머리에 「작품 제출」 링크.
- [ ] **Step 2:** 실행 → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `cd web && npm test` + 스모크 전부 PASS. 스크린샷 `/tmp/submit-*.png`.
- [ ] **Step 5: Commit** `feat(web): student submission page`

### Task 4: 강사 「제출물」 탭

**Files:**
- Modify: `web/admin/index.html`, `web/admin/admin.js`, `web/admin/admin.css`
- Test: `web/tests/smoke/admin_smoke.mjs`(+ stub)

**Interfaces:**
- Consumes: Task 3의 `formatSize`, `formatDate`(import from `/submit/model.js`), 표 `submissions`(강사 select 전체: `id,student_id,path,file_name,ext,size_bytes,memo,created_at`), `students`·`classes`(이미 로드).
- 화면: 탭 「제출물」(기존 탭 다음, 설정 앞). 거르기: 반 선택, 학생 선택(코드·별명). 표: 학생 코드, 별명, 파일 이름, 메모, 크기, 올린 날, [받기] [지우기](화면 안 확인). 최신순. 비었을 때 「아직 제출한 파일이 없어요.」
- [ ] **Step 1: 실패하는 스모크** — 탭 열면 stub 행 표시(파일 이름 textContent), 반·학생 거르기, 받기 → createSignedUrl(path,60,{download:이름}), 지우기 확인 → storage remove + 표 delete, CSP 오류 0.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `npm test` + 스모크 전부 PASS. 스크린샷 `/tmp/submit-admin.png`.
- [ ] **Step 5: Commit** `feat(admin): submissions tab`
