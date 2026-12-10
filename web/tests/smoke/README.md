Headless smoke for /robot/ (stubbed app.js, netlify CSP, no network, no real accounts):
`node web/tests/smoke/robot_smoke.mjs` (needs Playwright and /usr/bin/google-chrome; set PLAYWRIGHT_MJS to the playwright index.mjs path if not at /opt/npm-tools).

`node web/tests/smoke/admin_smoke.mjs` does the same for /admin/ (stubbed app.js via admin_stub_app.js, stubbed admin function and queries).
