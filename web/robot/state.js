// Send/stream state for the robot helper, free of DOM and network so node tests can drive it.
// deps: { stream(body,onDelta)->{done}|{error}, fetchList()->array|null, ui: {...hooks} }
import { lengthState, TOO_LONG } from './render.js';

export const TITLE_CHARS = 30;
export const RETRY_HINT = '답변이 끊겼어요. 다시 해 볼까요? 보낸 글을 입력창에 되돌려 놓았어요.';
export const LIST_FAIL = '대화 목록을 새로 불러오지 못했어요.';
const MODES = { chat: 'robot_chat', code: 'robot_code' };

// same rule as the server: first 30 characters of the trimmed text
export const titleOf = (text) => [...String(text).trim()].slice(0, TITLE_CHARS).join('');

export function createController({ stream, fetchList, ui }) {
  const s = { convId: null, streaming: false, convs: [], remaining: undefined };

  async function refresh() {
    const l = await fetchList();
    if (l) { s.convs = l; ui.list(l); return l; }
    ui.listFailed(s.convs.length > 0);
    return null;
  }

  async function send(raw, mode) {
    if (s.streaming) return false;
    const len = lengthState(raw);
    if (len.empty) return false;
    if (len.over) { ui.notice(TOO_LONG); return false; }
    s.streaming = true;
    ui.notice('');
    ui.streaming(true);
    const wasNew = !s.convId;
    ui.userBubble(raw);
    ui.clearInput();
    ui.aiStart();
    let text = '';
    const body = { feature: MODES[mode], text: raw };
    if (s.convId) body.conversationId = s.convId;
    let res;
    try {
      res = await stream(body, (d) => { text += d; ui.aiText(text); });
    } catch {
      res = { error: { code: 'network', message: RETRY_HINT } };
    }
    ui.aiText(text);
    try {
      if (res.done) {
        const d = res.done;
        ui.aiModel(d.model);
        if (d.remaining) { s.remaining = d.remaining; ui.remaining(d.remaining); }
        if (d.conversationId) s.convId = d.conversationId;
        s.streaming = false;
        ui.streaming(false);
        if (wasNew || !s.convs.some((c) => c.id === s.convId)) await refresh();
        else ui.list(s.convs);
        return true;
      }
      const err = res.error ?? { code: 'server', message: '' };
      if (err.code === 'network' && text) {
        ui.aiCut();
        ui.restoreInput(raw);
        ui.notice(RETRY_HINT);
      } else {
        ui.discard();
        if (!s.convId) ui.hello();
        ui.restoreInput(raw);
        ui.notice(err.message);
      }
      s.streaming = false;
      ui.streaming(false);
      if (err.code === 'network' && wasNew) {
        // the server may have created the conversation before the cut: adopt it, never make a second
        const l = await refresh();
        if (l && l[0] && l[0].title === titleOf(raw)) {
          s.convId = l[0].id;
          ui.list(s.convs);
        }
      }
      if (err.code === 'auth' || err.code === 'not_active') ui.logoutSoon();
      return false;
    } finally {
      if (s.streaming) { s.streaming = false; ui.streaming(false); }
    }
  }

  return {
    state: s,
    send,
    refresh,
    open(id) { s.convId = id; },
    reset() { s.convId = null; },
    setList(l) { s.convs = l; },
  };
}
