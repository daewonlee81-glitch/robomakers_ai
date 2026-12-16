Headless smoke for /robot/ (stubbed app.js, netlify CSP, no network, no real accounts):
`node web/tests/smoke/robot_smoke.mjs` (needs Playwright and /usr/bin/google-chrome; set PLAYWRIGHT_MJS to the playwright index.mjs path if not at /opt/npm-tools).

`node web/tests/smoke/admin_smoke.mjs` does the same for /admin/ (stubbed app.js via admin_stub_app.js, stubbed admin function and queries).

`node web/tests/smoke/login_smoke.mjs` checks the login page on a shared PC (an existing session shows "○○로 이어서 하기 / 다른 학생으로 로그인", sign-out clears `rm-invent-private-*`, 60-minute stale session signs out, PIN field 6–20 digits).

`node web/tests/smoke/proto_smoke.mjs` checks /proto/: grade-based safety notes and checklists, AI buttons only for middle/high, checks and comparison table kept per student, html-looking input stays text, blocked storage still usable.

`node web/tests/smoke/invent_smoke.mjs` checks that the example notebook never becomes the student's work (first edit starts a blank notebook; example name/school never reach localStorage).
