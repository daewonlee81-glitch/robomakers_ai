# 배포 안내 (이대원 매니저용)

학원 AI 도우미를 인터넷에 올리는 순서입니다. 위에서부터 차례대로 하면 됩니다.
주소는 `https://ai.robomakers.co.kr` 로 열립니다.

이미 끝난 것: Supabase 프로젝트와 서버 기능(chat, admin), 비밀값(Anthropic 키, 텔레그램 봇 토큰·채팅 ID), 강사 계정(`TEACHER`).
이 문서에는 비밀번호·키 값을 적지 않습니다.

---

## 1. GitHub에 올리기

1. GitHub에 로그인 → 오른쪽 위 `+` → **New repository**.
2. 이름 `robomakers_ai`, **Private**(비공개) 선택. README·.gitignore 추가는 모두 끔 → **Create repository**.
3. 받은 폴더(`robomakers_ai`)를 터미널(또는 Git Bash)에서 엽니다. 아래를 한 줄씩 실행합니다.
   (`<내계정>`은 본인 GitHub 아이디로 바꿉니다.)

```
cd robomakers_ai
git init
git add .
git commit -m "first commit"
git branch -M main
git remote add origin https://github.com/<내계정>/robomakers_ai.git
git push -u origin main
```

4. push할 때 로그인 창이 뜨면 GitHub 계정으로 로그인합니다(비밀번호 대신 토큰을 요구하면 GitHub → Settings → Developer settings → Personal access tokens에서 만든 토큰을 입력).

> 폴더에 이미 `.git`이 들어 있으면 `git init`은 건너뛰고 `git remote add`부터 합니다.

## 2. Netlify에 사이트 만들기

1. Netlify 로그인 → **Add new site → Import from Git**.
2. GitHub 연결 후 저장소 `robomakers_ai` 선택.
3. 설정:
   - Branch to deploy: `main`
   - Build command: **비워 둠**
   - Publish directory: `web`
4. **Deploy** 를 누릅니다. 1분쯤 뒤 `https://<사이트이름>.netlify.app` 으로 열리는지 확인합니다. (이 사이트이름을 아래 4번에서 씁니다.)

## 3. Netlify에 도메인 추가

1. 사이트 → **Domain management → Add a domain**.
2. `ai.robomakers.co.kr` 입력 → **Verify → Add domain**.
3. "DNS 설정이 필요하다"는 안내가 나오면 다음 단계로 넘어갑니다.

## 4. 가비아 DNS 설정

1. 가비아 → My가비아 → 도메인 관리 → `robomakers.co.kr` → **DNS 설정(DNS 관리)**.
2. 레코드 추가:
   - 타입: **CNAME**
   - 호스트: `ai`
   - 값/위치: `<사이트이름>.netlify.app.` (맨 끝의 점 `.` 까지 입력)
   - TTL: 기본값
3. 저장 후 Netlify 도메인 화면에서 **Verify DNS** 를 누릅니다. 반영에 몇 분~몇 시간 걸릴 수 있습니다.
4. 같은 화면 **HTTPS → Verify DNS configuration → Provision certificate**. 인증서가 "발급됨"이 되면 `https://ai.robomakers.co.kr` 가 열립니다. (자물쇠 표시 확인)

## 5. Supabase 주소 설정

Supabase → 프로젝트 → **Authentication → URL Configuration**
- **Site URL**: `https://ai.robomakers.co.kr`
- Save.

## 6. Claude(Anthropic) 월 사용 한도

Claude Console → **Settings → Limits** → 월 지출 한도(Monthly spend limit)를 **$50** 로 설정.
(앱 안에는 학원 예산 $40이 따로 있어서, 80%에 텔레그램 알림이 오고 100%에 로봇 코드 도우미가 멈춥니다. $50은 마지막 안전장치입니다.)

## 7. 텔레그램

이미 끝났습니다. 봇 `@robomakersgimpo_bot` 에 강사님이 먼저 말을 걸어 두었고 채팅 ID도 입력되어 있습니다. 따로 할 일이 없습니다.

---

## 첫 사용 점검 (순서대로)

1. `https://ai.robomakers.co.kr` 에서 강사 계정(`TEACHER`)으로 로그인 → 강사 화면(`/admin/`)이 열리는지 확인.
2. 시범 학생 3명을 **한꺼번에 만들기**로 생성 (PIN은 강사에게 따로 전달).
3. 학생마다 **동의일**을 입력.
4. **반**의 프로젝트 종료일을 입력.
5. 휴대폰에서 학생 코드와 6자리 숫자로 로그인.
6. 발명 노트에서 AI 피드백을 한 번 받아 보기.
7. 중·고등 학생으로 로봇 질문을 한 번 해 보기.
8. 강사 화면의 **비용** 탭에 기록과 금액이 나오는지 확인.
9. 일부러 부적절한 문장(예: 욕설)을 한 번 보내서, 텔레그램으로 차단 알림이 오는지 확인.
10. 점검에 쓴 시험 학생 데이터는 강사 화면에서 지우고, 실제 시범 학생 3명만 남깁니다.

## 문제가 생기면

- **로그인이 안 돼요**: 학생 코드(대소문자 무관)와 6자리 숫자를 다시 확인. 계속 안 되면 강사 화면에서 비밀번호(PIN)를 다시 만들어 전달. 정지된 계정이면 정지를 풀기.
- **"잠시 문제가 생겼어요"(502)**: 서버 쪽 오류입니다. 잠시 뒤 다시 해 보고, 계속되면 아래 로그를 확인. Anthropic 키가 맞는지, Console 크레딧이 남았는지도 확인.
- **"이번 달 예산에 도달"**: 학원 월 예산($40)이 찼습니다. 다음 달 1일(한국 시간)에 풀립니다. 급하면 Supabase 설정의 예산 값을 올릴 수 있습니다(Console 한도 $50도 함께 확인).
- **이용 시간 안내가 나와요**: 이용 시간은 07:00~23:00 입니다.
- **로그 보는 곳**: Supabase → **Edge Functions → chat(또는 admin) → Logs**.
- 사이트가 안 열리면 Netlify의 Deploys 화면에서 마지막 배포가 성공(Published)인지, 가비아 CNAME 값 끝의 점이 있는지 확인.
