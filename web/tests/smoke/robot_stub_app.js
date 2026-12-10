const db = { convs: [{ id: 'c-old', title: '이전 대화', created_at: '2026-12-01' }], msgs: { 'c-old': [{ role: 'user', content: '안녕' }, { role: 'assistant', content: '**반가워요**\n```py\nprint(1)\n```', model: 'claude-haiku-5-5' }, { role: 'assistant', content: '옛날 답', model: null }] }, calls: [], filters: [], selects: [] };
window.__db = db;
function q(table) {
  const o = { f: [], select: (c) => { o.cols = c; return o; }, order: () => o,
    eq: (k, v) => { o.f.push(['eq', k, v]); return o; }, in: (k, v) => { o.f.push(['in', k, v]); return o; },
    then: (res) => { db.filters.push([table, o.f]);
      if (table === 'conversations') return res({ data: db.convs, error: null });
      const id = o.f.find((x) => x[1] === 'conversation_id')[2];
      db.selects.push(o.cols);
      const cols = o.cols.split(',');
      return res({ data: (db.msgs[id] || []).map((m) => Object.fromEntries(cols.filter((c) => c in m).map((c) => [c, m[c]]))), error: null }); } };
  return o;
}
export const sb = { from: (t) => q(t) };
export async function requireStudent() { return window.__me || { id: 'stu-1', role: 'student', active: true, grade_group: 'middle' }; }
export async function logout() { window.__loggedOut = true; }
export async function chatStream(body, onDelta) {
  db.calls.push(body);
  const mode = window.__mode || 'ok';
  if (mode === 'err') return { error: { code: 'daily_limit', message: '오늘 코드 작업을 모두 썼어요.' } };
  for (const t of ['안녕! ', '<img src=x onerror=window.__xss=1> **굵게** ', '```py\nprint(', '1)']) { await new Promise((r) => setTimeout(r, 60)); onDelta(t); }
  if (mode === 'cut') { if (!body.conversationId) db.convs.unshift({ id: 'c-cut', title: body.text.slice(0, 30), created_at: '2026-12-10' }); }
  if (mode === 'cut') return { error: { code: 'network', message: '답변이 끊겼어요. 다시 해 볼까요?' } };
  if (!body.conversationId) db.convs.unshift({ id: 'c-new', title: body.text.slice(0, 30), created_at: '2026-12-10' });
  return { done: { type: 'done', conversationId: body.conversationId || 'c-new', model: 'claude-sonnet-5-5', remaining: { invent: 30, robot_chat: 58, robot_code: 14 } } };
}
export function aiBanner() { const b = document.createElement('div'); b.className = 'ai-banner'; b.textContent = 'AI 도우미와 대화 중입니다'; document.body.prepend(b); }
