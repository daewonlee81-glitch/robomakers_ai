# robomakers_ai

로보메이커스 학원 학생용 AI 도우미입니다. 발명 노트 피드백(초·중·고)과 로봇 코딩 질문(중·고)을 AI가 도와주고, 강사는 `/admin/` 화면에서 학생 계정·사용량·비용을 관리합니다.
AI는 발명 노트 문장을 대신 써 주지 않고, 학생 실명·연락처는 서버에 저장하지 않습니다.

## 폴더 구조

- `web/` 화면(정적 파일). `index.html` 로그인, `invent/` 발명 노트, `robot/` 로봇 도우미, `admin/` 강사 화면, `config.js` 공개 설정
- `web/tests/` 화면 로직 단위 테스트, `web/tests/smoke/` 헤드리스 브라우저 점검
- `supabase/migrations/` 데이터베이스 스키마 (0001 스키마, 0002 보강, 0003 삭제 기능)
- `supabase/functions/` 서버 기능 (`chat`, `admin` 등 Edge Function)
- `supabase/tests/` SQL 접근 규칙 점검과 라이브 점검 스크립트
- `netlify.toml` Netlify 배포·보안 헤더 설정
- `docs/deploy.md` 배포 안내

## 테스트

```
deno test --allow-env supabase/functions/
node --test web/tests/*.test.mjs
node web/tests/smoke/robot_smoke.mjs
node web/tests/smoke/admin_smoke.mjs
node web/tests/smoke/login_smoke.mjs
node web/tests/smoke/invent_smoke.mjs
```

스모크는 Playwright와 `/usr/bin/google-chrome`이 필요합니다(자세한 내용은 `web/tests/smoke/README.md`).
SQL 점검(`supabase/tests/rls_check.sql`)은 `local_mock.sql`, 0001~0003 마이그레이션과 함께 임시 Postgres에서 실행하는 방법이 파일 머리말에 있습니다.

## 문서

- 배포: [docs/deploy.md](docs/deploy.md)
- 설계 문서: https://claude.ai/artifact/A1YY48vHRuKJcwPCcCpTB6
