// Stub of /app.js for the admin smoke: a fake teacher, a table-driven query builder, and a recorded fetch.
const T = window.__t = { calls: [], rpcs: [], queries: [] };
const day = () => new Date().toISOString();
const D = window.__data = {
  students: [
    { id: 's1', code: 'RM27-01', nickname: '<img src=x onerror=window.__xss=1>', class_id: 'c1', grade_group: 'elem', role: 'student', active: true, consent_on: null, daily_limits: null },
    { id: 's2', code: 'RM27-02', nickname: '토끼', class_id: 'c1', grade_group: 'high', role: 'student', active: false, consent_on: '2026-12-01', daily_limits: { invent: 1, robot_chat: 2, robot_code: 3 } },
  ],
  classes: [{ id: 'c1', name: '월요일 A반', project_end_date: null }],
  messages: [
    { id: 1, student_id: 's1', feature: 'invent', role: 'user', blocked: false, cost_usd: 1.5, created_at: day() },
    { id: 2, student_id: 's1', feature: 'robot_code', role: 'user', blocked: false, cost_usd: 0.5, created_at: day() },
    { id: 3, student_id: 's1', feature: 'moderation', role: 'internal', blocked: false, cost_usd: 0.1, created_at: day() },
    { id: 4, student_id: 's2', feature: 'robot_chat', role: 'user', blocked: true, cost_usd: 0, created_at: day() },
    { id: 5, student_id: 's2', feature: 'invent', role: 'user', blocked: false, cost_usd: 1, created_at: '2020-03-10T00:00:00Z' },
  ],
  settings: { value: { monthly_budget_usd: 4, daily_limits: { invent: 30, robot_chat: 60, robot_code: 15 }, hours: { start: 7, end: 23 }, max_input_chars: 12000, models: { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5' } } },
  archive: [{ month: '2020-02', cost_usd: 2 }],
  inventions: [{ id: 'i1', student_id: 's1', title: '<b>화분</b>', data: { sMotive: '동기 <script>window.__xss=2</script>' }, ai: { sMotive: '<i>좋아요</i>' }, updated_at: day() }],
  conversations: [{ id: 'v1', student_id: 's1', title: '라인트레이서', created_at: day() }],
  convMessages: [
    { id: 10, conversation_id: 'v1', role: 'user', content: '안녕', blocked: false },
    { id: 11, conversation_id: 'v1', role: 'user', content: '나쁜말', blocked: true },
    { id: 12, conversation_id: 'v1', role: 'internal', content: 'ok', blocked: false },
    { id: 13, conversation_id: 'v1', role: 'assistant', content: '답1', blocked: false, model: 'claude-sonnet-5-5' },
    { id: 14, conversation_id: 'v1', role: 'assistant', content: '답2', blocked: false, model: 'my-odd-model' },
    { id: 15, conversation_id: 'v1', role: 'assistant', content: '답3', blocked: false, model: null },
    { id: 16, conversation_id: 'v1', role: 'assistant', content: '답4', blocked: true, model: 'claude-haiku-5-5' },
  ],
  submissions: [
    { id: 'f2', student_id: 's2', path: 's2/u2.pdf', file_name: '발명 설명서(최종).hwp', ext: 'hwp', size_bytes: 1258291, memo: '<b>메모</b> 둘', created_at: '2026-12-11T05:00:00Z' },
    { id: 'f1', student_id: 's1', path: 's1/u1.png', file_name: '<img src=x onerror=window.__xss=4>.png', ext: 'png', size_bytes: 348160, memo: '', created_at: '2026-12-10T05:00:00Z' },
  ],
  flags: [
    { id: 7, direction: 'input', reason: '<u>욕설</u>', reviewed: false, created_at: day(), students: { code: 'RM27-01' }, messages: { content: '<img src=x onerror=window.__xss=3>나쁜 첫 글', feature: 'robot_chat', created_at: day() } },
    { id: 8, direction: 'output', reason: '옛날', reviewed: true, created_at: day(), students: null, messages: null },
  ],
};
function q(table) {
  const o = { f: [], rows: null };
  const chain = (k) => (...a) => { o.f.push([k, ...a]); return o; };
  for (const k of ['select', 'order', 'limit']) o[k] = chain(k);
  o.eq = (c, v) => { o.f.push(['eq', c, v]); return o; };
  o.gte = chain('gte');
  o.in = (c, v) => { o.f.push(['in', c, v]); return o; };
  o.range = chain('range');
  const run = () => {
    T.queries.push([table, o.f]);
    let rows;
    if (table === 'messages') {
      const cid = o.f.find((x) => x[0] === 'eq' && x[1] === 'conversation_id');
      const cols = (o.f.find((x) => x[0] === 'select')?.[1] ?? '').split(',').map((c) => c.trim());
      rows = cid ? D.convMessages.filter((m) => m.conversation_id === cid[2] && o.f.some((x) => x[0] === 'in' && x[2].includes(m.role)))
        .map((m) => Object.fromEntries(cols.filter((c) => c in m).map((c) => [c, m[c]]))) // only selected columns, like PostgREST
        : D.messages.filter((m) => !o.f.some((x) => x[0] === 'eq' && x[1] === 'role' && m.role !== x[2]) && !o.f.some((x) => x[0] === 'eq' && x[1] === 'blocked' && m.blocked !== x[2])
          && !o.f.some((x) => x[0] === 'gte' && m.created_at < x[2]));
    } else if (table === 'students') rows = D.students.filter((s) => !o.f.some((x) => x[0] === 'eq' && x[1] === 'role' && s.role !== x[2]));
    else if (table === 'settings') rows = [D.settings];
    else if (table === 'cost_archive') rows = D.archive;
    else if (table === 'flags') rows = D.flags;
    else if (table === 'inventions') rows = D.inventions.filter((i) => i.student_id === o.f.find((x) => x[1] === 'student_id')?.[2]);
    else if (table === 'conversations') rows = D.conversations.filter((c) => c.student_id === o.f.find((x) => x[1] === 'student_id')?.[2]);
    else rows = D[table] ?? [];
    const r = o.f.find((x) => x[0] === 'range');
    if (r) rows = rows.slice(r[1], r[2] + 1);
    return rows;
  };
  o.maybeSingle = async () => ({ data: run()[0] ?? null, error: null });
  o.then = (res, rej) => Promise.resolve({ data: run(), error: null }).then(res, rej);
  return o;
}
T.storage = [];
const del = (table) => { const o = { then: (res, rej) => { const f = o.id; if (f != null) D[table] = D[table].filter((r) => r.id !== f); T.calls.push(['delete', table, f]); return Promise.resolve({ error: window.__delErr ? { message: 'x' } : null }).then(res, rej); }, eq: (c, v) => { o.id = v; return o; } }; return o; };
export const sb = {
  from: (t) => { const o = q(t); o.delete = () => del(t); return o; },
  storage: { from: (bucket) => ({
    createSignedUrl: async (path, secs, opts) => { T.storage.push(['sign', bucket, path, secs, opts]); return { data: { signedUrl: location.origin + '/__dl/f' }, error: null }; },
    remove: async (paths) => { T.storage.push(['remove', bucket, paths]); return { data: [], error: window.__rmErr ? { message: 'x' } : null }; },
  }) },
  rpc: async (name) => { T.rpcs.push(name); return { data: name === 'cost_this_month' ? 3.6 : null, error: null }; },
  auth: { getSession: async () => ({ data: { session: { access_token: 'tok', user: { id: 't1' } } } }) },
};
export async function requireStudent() { return { id: 't1', role: 'teacher', active: true }; }
export async function logout() { window.__loggedOut = true; }
