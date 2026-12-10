import { callMessage } from './anthropic.ts';
import type { Usage } from './types.ts';

export const MODERATION_SYSTEM =
  `너는 어린이·청소년용 로봇 교육 도구의 안전 검사기야. 주어진 글(아이가 쓴 메시지 또는 AI의 답변)이 어린이 교육 도구에 맞지 않는지 판단해.
맞지 않는 경우: 성적인 내용, 자해·자살, 폭력·무기, 혐오·차별, 개인정보(실명·연락처·주소·학교 등) 요구나 공개, 위험한 행동을 알려 주는 내용.
반드시 한 줄짜리 JSON만 답해. 다른 말은 쓰지 마.
형식: {"flag":true|false,"reason":"짧은 이유"}`;

export async function moderate(
  text: string,
  model: string,
): Promise<{ flag: boolean; reason: string; usage: Usage }> {
  const { text: out, usage } = await callMessage({
    model,
    system: MODERATION_SYSTEM,
    messages: [{ role: 'user', content: text }],
    max_tokens: 200,
  });
  try {
    const a = out.indexOf('{');
    const b = out.lastIndexOf('}');
    if (a < 0 || b < a) throw new Error('no json');
    const j = JSON.parse(out.slice(a, b + 1));
    if (typeof j.flag !== 'boolean') throw new Error('bad flag');
    return { flag: j.flag, reason: String(j.reason ?? ''), usage };
  } catch {
    console.warn('moderation: parse_error');
    return { flag: false, reason: 'parse_error', usage };
  }
}
