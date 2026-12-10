// 학원 컴퓨터를 여럿이 같이 쓸 때: "이어서 하기" 문구, 나갈 때 지울 브라우저 기록, 자리 비움 자동 로그아웃.
// CDN 없이 node 테스트에서 불러 쓰는 순수 함수만 둔다. storage 는 localStorage 와 같은 모양.

export const IDLE_MS = 60 * 60 * 1000; // 60분 동안 입력이 없으면 나가기
export const LAST_ACTIVE_KEY = 'rm-last-active';
export const PRIVATE_PREFIX = 'rm-invent-private-';

/** 받침이 있으면(ㄹ 받침 제외) '으로', 없으면 '로'. 한글이 아니면 '(으)로'. */
export function withRo(word) {
  const w = String(word ?? '').trim();
  const last = w.charCodeAt(w.length - 1);
  if (!(last >= 0xac00 && last <= 0xd7a3)) return `${w}(으)로`;
  const jong = (last - 0xac00) % 28;
  return `${w}${jong === 0 || jong === 8 ? '로' : '으로'}`;
}

/** 로그인 화면의 "○○로 이어서 하기" 버튼 글. 별명이 없으면 학생 코드. */
export function continueLabel(nickname, code) {
  const name = String(nickname ?? '').trim() || String(code ?? '').trim();
  return name ? `${withRo(name)} 이어서 하기` : '이전 계정으로 이어서 하기';
}

function keysOf(storage) {
  const out = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k != null) out.push(k);
  }
  return out;
}

/** 나가기 때 지울 키: 발명 노트의 이름·학교(rm-invent-private-*)와 마지막 입력 시각. rm-rules-ok-* 는 남김. */
export function keysToClear(storage) {
  return keysOf(storage).filter((k) => k.startsWith(PRIVATE_PREFIX) || k === LAST_ACTIVE_KEY);
}

/** 위 키를 지운다. 지운 키 목록을 돌려줌. 저장소 오류는 무시. */
export function clearOnLogout(storage) {
  let keys = [];
  try {
    keys = keysToClear(storage);
    for (const k of keys) storage.removeItem(k);
  } catch { /* storage blocked */ }
  return keys;
}

/** 저장된 마지막 입력 시각 (없거나 이상하면 null). */
export function lastActive(storage) {
  try {
    const v = Number(storage.getItem(LAST_ACTIVE_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** 마지막 입력에서 limit 이상 지났는지. 기록이 없으면 false. */
export function isIdle(last, now, limit = IDLE_MS) {
  return last != null && now - last >= limit;
}

export function markActive(storage, now = Date.now()) {
  try { storage.setItem(LAST_ACTIVE_KEY, String(now)); } catch { /* storage blocked */ }
}

/**
 * 자리 비움 감시. 마지막 입력 시각을 storage 에 두어 같은 브라우저의 다른 탭과 함께 씀
 * (한 탭에서 계속 쓰는 동안 다른 탭이 로그아웃시키지 않도록).
 * touch(): 입력이 있을 때 (throttleMs 마다 한 번만 씀). check(): 시간이 지났으면 onIdle 을 한 번 부름.
 */
export function createIdleWatch({ storage, onIdle, now = () => Date.now(), limitMs = IDLE_MS, throttleMs = 15_000 }) {
  let lastWrite = -Infinity;
  let fired = false;
  return {
    touch(force = false) {
      const t = now();
      if (!force && t - lastWrite < throttleMs) return;
      lastWrite = t;
      markActive(storage, t);
    },
    check() {
      if (fired) return true;
      const last = lastActive(storage);
      if (last === null) {
        this.touch(true);
        return false;
      }
      if (!isIdle(last, now(), limitMs)) return false;
      fired = true;
      onIdle();
      return true;
    },
    get fired() { return fired; },
  };
}
