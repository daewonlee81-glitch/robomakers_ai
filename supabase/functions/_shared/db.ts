// Database access for the chat function. The handler talks only to the `Db` interface;
// `createSupabaseDb` is the real implementation (service role, bypasses RLS).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { DEFAULT_SETTINGS, type Feature, type GradeGroup, type Settings } from './types.ts';
import type { HistMsg } from './history.ts';

export type GateFeature = 'invent' | 'robot_chat' | 'robot_code';

export type StudentRow = {
  id: string;
  code: string;
  grade_group: GradeGroup | null;
  role: 'student' | 'teacher';
  active: boolean;
  consent_on: string | null;
  daily_limits: Partial<Settings['daily_limits']> | null;
};

export type ConversationRow = { id: string; summary: string | null; summarized_upto: number };

export type MessageInsert = {
  student_id: string;
  feature: Feature;
  role: 'user' | 'assistant' | 'internal';
  content: string;
  conversation_id?: string | null;
  invention_id?: string | null;
  step_id?: string | null;
  model?: string | null;
  input_tokens?: number;
  output_tokens?: number;
  cache_write_tokens?: number;
  cache_read_tokens?: number;
  cost_usd?: number;
  blocked?: boolean;
};

export type FlagInsert = {
  student_id: string;
  message_id: number | null;
  direction: 'input' | 'output';
  reason: string;
};

export interface Db {
  /** auth uid of a valid access token, else null. */
  userIdFromJwt(jwt: string): Promise<string | null>;
  getStudent(id: string): Promise<StudentRow | null>;
  getSettings(): Promise<Settings>;
  /** role='user', not blocked, this KST day (public.usage_today). */
  usageToday(studentId: string, feature: GateFeature): Promise<number>;
  /** academy cost of this KST month (public.cost_this_month). */
  costThisMonth(): Promise<number>;
  getInvention(id: string, studentId: string): Promise<{ id: string; data: Record<string, unknown> } | null>;
  /** inventions.ai[stepId] = text; never touches data or updated_at. */
  setInventionAi(id: string, stepId: string, text: string): Promise<void>;
  getConversation(id: string, studentId: string): Promise<ConversationRow | null>;
  createConversation(studentId: string, title: string): Promise<string>;
  /** last `n` user/assistant (not blocked) messages, oldest first. */
  recentMessages(conversationId: string, n: number): Promise<HistMsg[]>;
  /** number of user/assistant (not blocked) messages. */
  countMessages(conversationId: string): Promise<number>;
  /** user/assistant (not blocked) messages from position `offset` (0-based), oldest first. */
  messagesFrom(conversationId: string, offset: number): Promise<HistMsg[]>;
  updateConversationSummary(id: string, summary: string, summarizedUpto: number): Promise<void>;
  insertMessage(row: MessageInsert): Promise<number>;
  /** messages.blocked = true (a counted request that must not count after all). */
  markBlocked(messageId: number): Promise<void>;
  /** Delete a conversation (only used for one created by a request that produced nothing). */
  deleteConversation(id: string): Promise<void>;
  insertFlag(row: FlagInsert): Promise<void>;
  /** Sets settings.budget_alert_sent_month = month unless it already is; true when this call set it. */
  claimBudgetAlert(month: string): Promise<boolean>;
  /** Undo claimBudgetAlert(month) (alert could not be sent): back to `prev` if it is still `month`. */
  releaseBudgetAlert(month: string, prev: string | null): Promise<void>;
}

function check<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`db ${what}: ${r.error.message}`);
  return r.data;
}

export function mergeSettings(v: Partial<Settings> | null | undefined): Settings {
  const s = v ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    models: { ...DEFAULT_SETTINGS.models, ...(s.models ?? {}) },
    daily_limits: { ...DEFAULT_SETTINGS.daily_limits, ...(s.daily_limits ?? {}) },
    hours: { ...DEFAULT_SETTINGS.hours, ...(s.hours ?? {}) },
  };
}

const CHAT_ROLES = ['user', 'assistant'];

export function createSupabaseDb(url: string, serviceKey: string): Db {
  const sb: SupabaseClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const convMsgs = () =>
    sb.from('messages').select('role, content').in('role', CHAT_ROLES).eq('blocked', false);

  return {
    async userIdFromJwt(jwt) {
      const { data, error } = await sb.auth.getUser(jwt);
      // network / auth-server failure is a server error, not a bad token
      if (error && (!error.status || error.status >= 500)) throw new Error(`auth getUser: ${error.message}`);
      if (error || !data?.user) return null;
      return data.user.id;
    },
    async getStudent(id) {
      const r = await sb.from('students')
        .select('id, code, grade_group, role, active, consent_on, daily_limits')
        .eq('id', id).maybeSingle();
      return check(r, 'getStudent') as StudentRow | null;
    },
    async getSettings() {
      const r = await sb.from('settings').select('value').eq('id', 1).maybeSingle();
      const row = check(r, 'getSettings') as { value: Partial<Settings> } | null;
      return mergeSettings(row?.value);
    },
    async usageToday(studentId, feature) {
      const r = await sb.rpc('usage_today', { p_student: studentId, p_feature: feature });
      return Number(check(r, 'usageToday') ?? 0);
    },
    async costThisMonth() {
      const r = await sb.rpc('cost_this_month');
      return Number(check(r, 'costThisMonth') ?? 0);
    },
    async getInvention(id, studentId) {
      const r = await sb.from('inventions').select('id, data')
        .eq('id', id).eq('student_id', studentId).maybeSingle();
      return check(r, 'getInvention') as { id: string; data: Record<string, unknown> } | null;
    },
    async setInventionAi(id, stepId, text) {
      // PostgREST has no jsonb_set; read-merge-write of the `ai` column only.
      // updated_at has no trigger, so the student's save_invention concurrency check is unaffected.
      const cur = check(await sb.from('inventions').select('ai').eq('id', id).maybeSingle(), 'readAi') as
        | { ai: Record<string, string> | null }
        | null;
      if (!cur) return;
      const ai = { ...(cur.ai ?? {}), [stepId]: text };
      check(await sb.from('inventions').update({ ai }).eq('id', id), 'setInventionAi');
    },
    async getConversation(id, studentId) {
      const r = await sb.from('conversations').select('id, summary, summarized_upto')
        .eq('id', id).eq('student_id', studentId).maybeSingle();
      return check(r, 'getConversation') as ConversationRow | null;
    },
    async createConversation(studentId, title) {
      const r = await sb.from('conversations').insert({ student_id: studentId, title }).select('id').single();
      return (check(r, 'createConversation') as { id: string }).id;
    },
    async recentMessages(conversationId, n) {
      const r = await convMsgs().eq('conversation_id', conversationId)
        .order('id', { ascending: false }).limit(n);
      return (check(r, 'recentMessages') as HistMsg[]).reverse();
    },
    async countMessages(conversationId) {
      const r = await sb.from('messages').select('id', { count: 'exact', head: true })
        .eq('conversation_id', conversationId).in('role', CHAT_ROLES).eq('blocked', false);
      if (r.error) throw new Error(`db countMessages: ${r.error.message}`);
      return r.count ?? 0;
    },
    async messagesFrom(conversationId, offset) {
      const r = await convMsgs().eq('conversation_id', conversationId)
        .order('id', { ascending: true }).range(offset, offset + 999);
      return check(r, 'messagesFrom') as HistMsg[];
    },
    async updateConversationSummary(id, summary, summarizedUpto) {
      check(
        await sb.from('conversations').update({ summary, summarized_upto: summarizedUpto }).eq('id', id),
        'updateConversationSummary',
      );
    },
    async insertMessage(row) {
      const r = await sb.from('messages').insert(row).select('id').single();
      return Number((check(r, 'insertMessage') as { id: number }).id);
    },
    async markBlocked(messageId) {
      check(await sb.from('messages').update({ blocked: true }).eq('id', messageId), 'markBlocked');
    },
    async deleteConversation(id) {
      check(await sb.from('conversations').delete().eq('id', id), 'deleteConversation');
    },
    async insertFlag(row) {
      check(await sb.from('flags').insert(row), 'insertFlag');
    },
    async claimBudgetAlert(month) {
      const cur = check(await sb.from('settings').select('value').eq('id', 1).maybeSingle(), 'readSettings') as
        | { value: Record<string, unknown> }
        | null;
      if (!cur || cur.value?.budget_alert_sent_month === month) return false;
      // Compare-and-set on the month key so two concurrent requests send one alert.
      const prev = cur.value?.budget_alert_sent_month;
      let q = sb.from('settings').update({ value: { ...cur.value, budget_alert_sent_month: month } }).eq('id', 1);
      q = typeof prev === 'string'
        ? q.eq('value->>budget_alert_sent_month', prev)
        : q.is('value->>budget_alert_sent_month', null); // ->> is SQL NULL for JSON null and missing
      const r = await q.select('id');
      return (check(r, 'claimBudgetAlert') as unknown[]).length > 0;
    },
    async releaseBudgetAlert(month, prev) {
      const cur = check(await sb.from('settings').select('value').eq('id', 1).maybeSingle(), 'readSettings') as
        | { value: Record<string, unknown> }
        | null;
      if (!cur || cur.value?.budget_alert_sent_month !== month) return;
      check(
        await sb.from('settings').update({ value: { ...cur.value, budget_alert_sent_month: prev } })
          .eq('id', 1).eq('value->>budget_alert_sent_month', month),
        'releaseBudgetAlert',
      );
    },
  };
}
