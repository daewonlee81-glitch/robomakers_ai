// Pure helpers for the robot helper page (no DOM, no CDN) so node tests can run them.
// Rendering rule: escape everything first; only fenced code, line breaks and **bold** become markup.

export const MAX_CHARS = 12000;
export const TOO_LONG = '글이 너무 길어요. 문제가 있는 부분만 붙여 주세요.';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const OPEN = /^ {0,3}```([^`]*)$/;
const CLOSE = /^ {0,3}```\s*$/;

// -> [{type:'text', text} | {type:'code', lang, code, open}]
export function parseBlocks(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let text = [];
  let code = null;
  const flush = () => {
    if (text.length) out.push({ type: 'text', text: text.join('\n') });
    text = [];
  };
  for (const line of lines) {
    if (code) {
      if (CLOSE.test(line)) {
        out.push({ type: 'code', lang: code.lang, code: code.lines.join('\n'), open: false });
        code = null;
      } else code.lines.push(line);
      continue;
    }
    const m = OPEN.exec(line);
    if (m) {
      flush();
      const lang = (m[1].trim().split(/\s+/)[0] || '').replace(/[^A-Za-z0-9_+#.-]/g, '').slice(0, 20);
      code = { lang, lines: [] };
    } else text.push(line);
  }
  if (code) out.push({ type: 'code', lang: code.lang, code: code.lines.join('\n'), open: true });
  else flush();
  return out;
}

const inline = (s) => esc(s).replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');

function codeHtml(b) {
  const lines = b.code === '' && b.open ? [] : b.code.split('\n');
  const body = lines.map((l) => `<span class="cl">${esc(l)}\n</span>`).join('');
  const lang = b.lang ? esc(b.lang) : '코드';
  return `<div class="code${b.open ? ' open' : ''}"><div class="code-head"><span class="lang">${lang}</span>`
    + `<button type="button" class="copy">복사</button></div><pre><code>${body}</code></pre></div>`;
}

export function renderMessage(src) {
  return parseBlocks(src).map((b) => {
    if (b.type === 'code') return codeHtml(b);
    const t = b.text.replace(/^\n+|\n+$/g, '');
    return t ? `<div class="para">${t.split('\n').map(inline).join('<br>')}</div>` : '';
  }).join('');
}

export function lengthState(text) {
  const n = String(text ?? '').length;
  return {
    n,
    over: n > MAX_CHARS,
    empty: !String(text ?? '').trim(),
    label: `${n.toLocaleString('en-US')} / ${MAX_CHARS.toLocaleString('en-US')}`,
  };
}

export function remainingText(r) {
  const ok = (v) => Number.isFinite(v);
  if (!r || !ok(r.robot_chat) || !ok(r.robot_code)) return '오늘 남은 횟수: —';
  return `오늘 남은 횟수: 질문 ${r.robot_chat} · 코드 ${r.robot_code}`;
}

export const convTitle = (c) => String(c?.title ?? '').trim() || '새 대화';

export const sendKey = (e) => Boolean(e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing);

export const PREFILL_MAX = 200;
/** 다른 화면이 ?q= 로 넘긴 질문 머리말. 앞 공백만 정리하고 200자에서 자름. 없으면 ''. */
export function queryPrefill(search) {
  let q = '';
  try { q = new URLSearchParams(search).get('q') ?? ''; } catch { return ''; }
  return [...q.trimStart()].slice(0, PREFILL_MAX).join('');
}
