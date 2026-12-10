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
export async function chatStream() { return { error: { code: 'server', message: 'x' } }; }
export function aiBanner() { const b = document.createElement('div'); b.className = 'ai-banner'; b.textContent = 'AI 도우미와 대화 중입니다'; document.body.prepend(b); }
