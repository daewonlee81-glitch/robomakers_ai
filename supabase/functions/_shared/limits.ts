import { inHours } from './kst.ts';
import type { Gate, Settings } from './types.ts';

type GateFeature = 'invent' | 'robot_chat' | 'robot_code';

const DAILY_LIMIT_MESSAGE: Record<GateFeature, string> = {
  invent: '오늘 발명 노트 피드백은 다 썼어요. 내일 다시 할 수 있어요.',
  robot_chat: '오늘 질문은 다 썼어요. 내일 다시 할 수 있어요.',
  robot_code: '오늘 코드 작업은 다 썼어요. 내일 다시 할 수 있어요.',
};

const DEFAULT_MODEL: Record<GateFeature, 'haiku' | 'sonnet'> = {
  invent: 'sonnet',
  robot_chat: 'haiku',
  robot_code: 'sonnet',
};

/** Effective daily limit: a numeric per-student override wins, anything else falls back to settings. */
export function effectiveLimit(
  feature: GateFeature,
  settings: Settings,
  studentLimits?: Partial<Settings['daily_limits']> | null,
): number {
  const own = studentLimits?.[feature];
  return typeof own === 'number' && Number.isFinite(own) ? own : settings.daily_limits[feature];
}

export function gate(args: {
  now: Date;
  feature: GateFeature;
  usedToday: number;
  monthCost: number;
  inputChars: number;
  settings: Settings;
  studentLimits?: Partial<Settings['daily_limits']> | null;
}): Gate {
  const { now, feature, usedToday, monthCost, inputChars, settings, studentLimits } = args;

  if (inputChars > settings.max_input_chars) {
    return { ok: false, code: 'too_long', message: '글이 너무 길어요. 문제가 있는 부분만 붙여 주세요.' };
  }
  if (!inHours(now, settings.hours)) {
    return {
      ok: false,
      code: 'outside_hours',
      message: `지금은 쉬는 시간이에요. 아침 ${settings.hours.start}시부터 밤 ${settings.hours.end > 12 ? settings.hours.end - 12 : settings.hours.end}시까지 쓸 수 있어요.`,
    };
  }

  let model = DEFAULT_MODEL[feature];
  if (monthCost >= settings.monthly_budget_usd) {
    if (feature === 'robot_code') {
      return {
        ok: false,
        code: 'budget_exceeded',
        message: '이번 달 AI 도우미를 다 썼어요. 다음 달에 다시 만나요.',
      };
    }
    if (feature === 'invent') model = 'haiku';
  }

  const limit = effectiveLimit(feature, settings, studentLimits);
  if (usedToday >= limit) {
    return { ok: false, code: 'daily_limit', message: DAILY_LIMIT_MESSAGE[feature] };
  }
  return { ok: true, model };
}
