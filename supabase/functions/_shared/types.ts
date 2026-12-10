export type Feature = 'invent' | 'robot_chat' | 'robot_code' | 'moderation' | 'summary';
export type GradeGroup = 'elem' | 'middle' | 'high';
export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
};
export type Settings = {
  models: { haiku: string; sonnet: string };
  daily_limits: { invent: number; robot_chat: number; robot_code: number };
  hours: { start: number; end: number };
  monthly_budget_usd: number;
  max_input_chars: number;
  budget_alert_sent_month: string | null;
};
export type Gate =
  | { ok: true; model: 'haiku' | 'sonnet' }
  | {
    ok: false;
    code: 'outside_hours' | 'daily_limit' | 'budget_exceeded' | 'too_long';
    message: string;
  };

export const DEFAULT_SETTINGS: Settings = {
  models: { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5' },
  daily_limits: { invent: 30, robot_chat: 60, robot_code: 15 },
  hours: { start: 7, end: 23 },
  monthly_budget_usd: 40,
  max_input_chars: 12000,
  budget_alert_sent_month: null,
};
