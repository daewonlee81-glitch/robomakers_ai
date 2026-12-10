// Stub of /app.js for the invent smoke: a new elementary student with no saved invention; records save_invention calls.
const T = window.__t = { rpcs: [] };
function q() {
  const o = {};
  for (const k of ['select', 'eq', 'order', 'limit']) o[k] = () => o;
  o.maybeSingle = async () => ({ data: null, error: null });
  o.then = (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej);
  return o;
}
export const sb = {
  from: () => q(),
  rpc: async (name, args) => { T.rpcs.push([name, JSON.parse(JSON.stringify(args))]); return { data: `2026-12-10T00:00:0${T.rpcs.length}Z`, error: null }; },
  storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: new Error('x') }), upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
};
export async function requireStudent() { return { id: 'stu-1', role: 'student', active: true, grade_group: 'elem' }; }
export async function logout() { window.__loggedOut = true; }
export async function chatStream(body, onDelta) {
  T.chats = (T.chats || 0) + 1;
  const mode = window.__chat || 'error';
  if (mode === 'error') return { error: { code: 'server', message: 'x' } };
  onDelta('좋은 생각이에요.');
  if (mode === 'cut') return { error: { code: 'network', message: '답변이 끊겼어요. 다시 해 볼까요?' } };
  return { done: { type: 'done', messageId: 'm1', conversationId: 'c1', model: window.__model, remaining: { invent: 5 } } };
}
export function aiBanner() { const b = document.createElement('div'); b.className = 'ai-banner'; b.textContent = 'AI 도우미와 대화 중입니다'; document.body.prepend(b); }
