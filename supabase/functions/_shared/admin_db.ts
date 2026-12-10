// Database / Auth / Storage access for the admin function. The handler talks only to the
// `AdminDb` interface; `createSupabaseAdminDb` is the real implementation (service role).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type { GradeGroup } from './types.ts';

export type AdminStudent = { id: string; role: 'student' | 'teacher'; active: boolean };

export type NewStudent = {
  id: string;
  code: string;
  nickname: string;
  class_id: string | null;
  grade_group: GradeGroup;
};

export type StudentPatch = {
  active?: boolean;
  consent_on?: string | null;
  daily_limits?: Record<string, number> | null;
};

export type StorageBucket = 'figures' | 'submissions';

export type StorageEntry = { name: string; folder: boolean };

export interface AdminDb {
  /** auth uid of a valid access token, else null. */
  userIdFromJwt(jwt: string): Promise<string | null>;
  getStudent(id: string): Promise<AdminStudent | null>;
  /** a students row with this code exists. */
  codeExists(code: string): Promise<boolean>;
  /** id of the class with this name; created when missing (race-safe: classes.name is unique). */
  classIdByName(name: string): Promise<string>;
  /** confirmed auth user; 'exists' when the email is taken. */
  createAuthUser(email: string, password: string): Promise<{ id: string } | 'exists'>;
  /** deleting the auth user cascades to the students row (and inventions/conversations). */
  deleteAuthUser(id: string): Promise<void>;
  /** id of the auth user with this email (case-insensitive), else null (public.auth_user_id_by_email). */
  authUserIdByEmail(email: string): Promise<string | null>;
  /** add to purge_queue (figures and submitted files removed by purge_storage); no-op when already queued. */
  queuePurge(studentId: string): Promise<void>;
  /** 'exists' on a duplicate code / id; throws on any other error. */
  insertStudent(row: NewStudent): Promise<'ok' | 'exists'>;
  setPassword(userId: string, password: string): Promise<void>;
  /** deletes the user's auth sessions + refresh tokens (public.revoke_sessions). */
  revokeSessions(userId: string): Promise<number>;
  /** updates a role='student' row; false when there is none. */
  updateStudent(id: string, patch: StudentPatch): Promise<boolean>;
  updateClassEnd(id: string, projectEndDate: string | null): Promise<boolean>;
  /** raw settings.value (row id 1). */
  getSettingsValue(): Promise<Record<string, unknown>>;
  /** writes settings.value only if budget_alert_sent_month is still `alertMonth` (the one key chat writes). */
  casSettingsValue(alertMonth: string | null, value: Record<string, unknown>): Promise<boolean>;
  /** flags.reviewed = true; false when no such flag. */
  reviewFlag(id: number): Promise<boolean>;
  /** student ids waiting for figure and submission file removal, oldest first. */
  purgeQueue(limit: number): Promise<string[]>;
  dequeue(studentId: string): Promise<void>;
  /** one level of `bucket` under `prefix` (all pages). */
  listObjects(bucket: StorageBucket, prefix: string): Promise<StorageEntry[]>;
  removeObjects(bucket: StorageBucket, paths: string[]): Promise<void>;
}

function check<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`db ${what}: ${r.error.message}`);
  return r.data;
}

const PAGE = 1000;

export function createSupabaseAdminDb(url: string, serviceKey: string): AdminDb {
  const sb: SupabaseClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  return {
    async userIdFromJwt(jwt) {
      const { data, error } = await sb.auth.getUser(jwt);
      if (error && (!error.status || error.status >= 500)) throw new Error(`auth getUser: ${error.message}`);
      if (error || !data?.user) return null;
      return data.user.id;
    },
    async getStudent(id) {
      const r = await sb.from('students').select('id, role, active').eq('id', id).maybeSingle();
      return check(r, 'getStudent') as AdminStudent | null;
    },
    async codeExists(code) {
      const r = await sb.from('students').select('id').eq('code', code).limit(1);
      return (check(r, 'codeExists') as unknown[]).length > 0;
    },
    async classIdByName(name) {
      const found = check(
        await sb.from('classes').select('id').eq('name', name).order('created_at').limit(1),
        'findClass',
      ) as { id: string }[];
      if (found.length) return found[0].id;
      // insert … on conflict (name) do nothing, then read whichever row won
      check(
        await sb.from('classes').upsert({ name }, { onConflict: 'name', ignoreDuplicates: true }),
        'createClass',
      );
      const r = await sb.from('classes').select('id').eq('name', name).single();
      return (check(r, 'findClass') as { id: string }).id;
    },
    async createAuthUser(email, password) {
      const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) {
        const code = (error as { code?: string }).code;
        if (code === 'email_exists' || code === 'user_already_exists' || /already (been )?registered|already exists/i.test(error.message)) {
          return 'exists';
        }
        throw new Error(`auth createUser: ${error.message}`);
      }
      if (!data?.user) throw new Error('auth createUser: no user returned');
      return { id: data.user.id };
    },
    async deleteAuthUser(id) {
      const { error } = await sb.auth.admin.deleteUser(id);
      if (error) throw new Error(`auth deleteUser: ${error.message}`);
    },
    async authUserIdByEmail(email) {
      const r = await sb.rpc('auth_user_id_by_email', { p_email: email });
      const id = check(r, 'authUserIdByEmail') as string | null;
      return typeof id === 'string' && id ? id : null;
    },
    async queuePurge(studentId) {
      check(
        await sb.from('purge_queue').upsert({ student_id: studentId }, { onConflict: 'student_id', ignoreDuplicates: true }),
        'queuePurge',
      );
    },
    async insertStudent(row) {
      const r = await sb.from('students').insert({
        ...row,
        role: 'student',
        active: true,
        consent_on: null,
      });
      if (r.error) {
        if ((r.error as { code?: string }).code === '23505') return 'exists';
        throw new Error(`db insertStudent: ${r.error.message}`);
      }
      return 'ok';
    },
    async setPassword(userId, password) {
      const { error } = await sb.auth.admin.updateUserById(userId, { password });
      if (error) throw new Error(`auth updateUserById: ${error.message}`);
    },
    async revokeSessions(userId) {
      const r = await sb.rpc('revoke_sessions', { p_user: userId });
      return Number(check(r, 'revokeSessions') ?? 0);
    },
    async updateStudent(id, patch) {
      const r = await sb.from('students').update(patch).eq('id', id).eq('role', 'student').select('id');
      return (check(r, 'updateStudent') as unknown[]).length > 0;
    },
    async updateClassEnd(id, projectEndDate) {
      const r = await sb.from('classes').update({ project_end_date: projectEndDate }).eq('id', id).select('id');
      return (check(r, 'updateClassEnd') as unknown[]).length > 0;
    },
    async getSettingsValue() {
      const r = await sb.from('settings').select('value').eq('id', 1).maybeSingle();
      const row = check(r, 'getSettingsValue') as { value: Record<string, unknown> } | null;
      return row?.value && typeof row.value === 'object' ? row.value : {};
    },
    async casSettingsValue(alertMonth, value) {
      let q = sb.from('settings').update({ value }).eq('id', 1);
      q = alertMonth === null
        ? q.is('value->>budget_alert_sent_month', null)
        : q.eq('value->>budget_alert_sent_month', alertMonth);
      const r = await q.select('id');
      return (check(r, 'casSettingsValue') as unknown[]).length > 0;
    },
    async reviewFlag(id) {
      const r = await sb.from('flags').update({ reviewed: true }).eq('id', id).select('id');
      return (check(r, 'reviewFlag') as unknown[]).length > 0;
    },
    async purgeQueue(limit) {
      const r = await sb.from('purge_queue').select('student_id').order('queued_at').limit(limit);
      return (check(r, 'purgeQueue') as { student_id: string }[]).map((x) => x.student_id);
    },
    async dequeue(studentId) {
      check(await sb.from('purge_queue').delete().eq('student_id', studentId), 'dequeue');
    },
    async listObjects(bucket, prefix) {
      const out: StorageEntry[] = [];
      for (let offset = 0;; offset += PAGE) {
        const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
        if (error) throw new Error(`storage list ${prefix}: ${error.message}`);
        const page = data ?? [];
        // folders come back as entries without an id
        for (const e of page) out.push({ name: e.name, folder: e.id === null || e.id === undefined });
        if (page.length < PAGE) return out;
      }
    },
    async removeObjects(bucket, paths) {
      for (let i = 0; i < paths.length; i += PAGE) {
        const { error } = await sb.storage.from(bucket).remove(paths.slice(i, i + PAGE));
        if (error) throw new Error(`storage remove: ${error.message}`);
      }
    },
  };
}
