import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { createHandler, randomPin } from './handler.ts';
import type { AdminDb, AdminStudent, NewStudent, StorageEntry, StudentPatch } from '../_shared/admin_db.ts';
import { DEFAULT_SETTINGS } from '../_shared/types.ts';

const TEACHER_ID = 'aaaaaaaa-0000-4000-8000-00000000000c';
const STUDENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '11111111-1111-4111-8111-222222222222';
const CLASS_ID = 'cccccccc-0000-4000-8000-000000000001';
const TEACHER_TOKEN = 'teacher-token';
const STUDENT_TOKEN = 'student-token';

type StudentRec = AdminStudent & Partial<NewStudent> & StudentPatch;

class FakeDb implements AdminDb {
  students = new Map<string, StudentRec>();
  authUsers = new Map<string, { email: string; password: string }>();
  classes = new Map<string, { name: string; project_end_date: string | null }>();
  settings: Record<string, unknown> = structuredClone(DEFAULT_SETTINGS) as unknown as Record<string, unknown>;
  flags = new Map<number, { reviewed: boolean }>();
  queue: string[] = [];
  files = new Set<string>();
  subFiles = new Set<string>();
  failRemoveIn = new Set<string>();
  revoked: string[] = [];
  deletedAuth: string[] = [];
  calls: string[] = [];
  seq = 0;
  failInsertStudent: 'throw' | 'exists' | null = null;
  casFailures = 0;
  failRemove = false;
  failDeleteAuth = false;
  failSetPassword = false;
  /** n-th revokeSessions call (1-based) fails; 0 = never */
  failRevoke = 0;
  revokeCalls = 0;

  constructor() {
    this.students.set(TEACHER_ID, { id: TEACHER_ID, role: 'teacher', active: true, code: 'TEACHER' });
    this.students.set(STUDENT_ID, { id: STUDENT_ID, role: 'student', active: true, code: 'RM27-90' });
    this.authUsers.set(TEACHER_ID, { email: 'teacher@students.robomakers.co.kr', password: 'secret' });
    this.authUsers.set(STUDENT_ID, { email: 'rm27-90@students.robomakers.co.kr', password: '111111' });
    this.classes.set(CLASS_ID, { name: '기존반', project_end_date: null });
    this.flags.set(7, { reviewed: false });
  }
  userIdFromJwt(jwt: string) {
    return Promise.resolve(jwt === TEACHER_TOKEN ? TEACHER_ID : jwt === STUDENT_TOKEN ? STUDENT_ID : null);
  }
  getStudent(id: string) {
    const s = this.students.get(id);
    return Promise.resolve(s ? { id: s.id, role: s.role, active: s.active } : null);
  }
  codeExists(code: string) {
    return Promise.resolve([...this.students.values()].some((s) => s.code === code));
  }
  classIdByName(name: string) {
    this.calls.push(`class:${name}`);
    for (const [id, c] of this.classes) if (c.name === name) return Promise.resolve(id);
    const id = `cccccccc-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`;
    this.classes.set(id, { name, project_end_date: null });
    return Promise.resolve(id);
  }
  createAuthUser(email: string, password: string) {
    this.calls.push(`createAuth:${email}`);
    if ([...this.authUsers.values()].some((u) => u.email === email)) return Promise.resolve('exists' as const);
    const id = `99999999-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`;
    this.authUsers.set(id, { email, password });
    return Promise.resolve({ id });
  }
  deleteAuthUser(id: string) {
    if (this.failDeleteAuth) return Promise.reject(new Error('auth down'));
    this.deletedAuth.push(id);
    this.authUsers.delete(id);
    this.students.delete(id); // students.id references auth.users on delete cascade
    return Promise.resolve();
  }
  authUserIdByEmail(email: string) {
    for (const [id, u] of this.authUsers) if (u.email === email.trim().toLowerCase()) return Promise.resolve(id);
    return Promise.resolve(null);
  }
  queuePurge(studentId: string) {
    if (!this.queue.includes(studentId)) this.queue.push(studentId);
    return Promise.resolve();
  }
  insertStudent(row: NewStudent) {
    if (this.failInsertStudent === 'throw') return Promise.reject(new Error('db down'));
    if (this.failInsertStudent === 'exists') return Promise.resolve('exists' as const);
    if ([...this.students.values()].some((s) => s.code === row.code)) return Promise.resolve('exists' as const);
    this.students.set(row.id, { ...row, role: 'student', active: true, consent_on: null });
    return Promise.resolve('ok' as const);
  }
  setPassword(userId: string, password: string) {
    if (this.failSetPassword) return Promise.reject(new Error('auth down'));
    this.authUsers.get(userId)!.password = password;
    return Promise.resolve();
  }
  revokeSessions(userId: string) {
    this.revokeCalls++;
    if (this.failRevoke === this.revokeCalls) return Promise.reject(new Error('rpc missing'));
    this.revoked.push(userId);
    return Promise.resolve(1);
  }
  updateStudent(id: string, patch: StudentPatch) {
    const s = this.students.get(id);
    if (!s || s.role !== 'student') return Promise.resolve(false);
    Object.assign(s, patch);
    return Promise.resolve(true);
  }
  updateClassEnd(id: string, d: string | null) {
    const c = this.classes.get(id);
    if (!c) return Promise.resolve(false);
    c.project_end_date = d;
    return Promise.resolve(true);
  }
  getSettingsValue() {
    return Promise.resolve(structuredClone(this.settings));
  }
  casSettingsValue(alertMonth: string | null, value: Record<string, unknown>) {
    if (this.casFailures > 0) {
      this.casFailures--;
      this.settings.budget_alert_sent_month = '2026-12'; // chat claimed the alert meanwhile
      return Promise.resolve(false);
    }
    if ((this.settings.budget_alert_sent_month ?? null) !== alertMonth) return Promise.resolve(false);
    this.settings = structuredClone(value);
    return Promise.resolve(true);
  }
  reviewFlag(id: number) {
    const f = this.flags.get(id);
    if (!f) return Promise.resolve(false);
    f.reviewed = true;
    return Promise.resolve(true);
  }
  purgeQueue(limit: number) {
    return Promise.resolve(this.queue.slice(0, limit));
  }
  dequeue(studentId: string) {
    this.queue = this.queue.filter((q) => q !== studentId);
    return Promise.resolve();
  }
  listObjects(bucket: 'figures' | 'submissions', prefix: string) {
    const p = prefix.endsWith('/') ? prefix : `${prefix}/`;
    const seen = new Map<string, StorageEntry>();
    for (const f of this.bucketFiles(bucket)) {
      if (!f.startsWith(p)) continue;
      const rest = f.slice(p.length);
      const [head, ...tail] = rest.split('/');
      seen.set(head, { name: head, folder: tail.length > 0 });
    }
    return Promise.resolve([...seen.values()]);
  }
  removeObjects(bucket: 'figures' | 'submissions', paths: string[]) {
    if (this.failRemove || this.failRemoveIn.has(bucket)) return Promise.reject(new Error('storage down'));
    const set = this.bucketFiles(bucket);
    for (const p of paths) set.delete(p);
    return Promise.resolve();
  }
  bucketFiles(bucket: 'figures' | 'submissions') {
    return bucket === 'figures' ? this.files : this.subFiles;
  }
}

function setup(pins: string[] = []) {
  const db = new FakeDb();
  let n = 0;
  const handler = createHandler({ db, pin: pins.length ? () => pins[n++ % pins.length] : undefined });
  const call = async (body: unknown, token: string | null = TEACHER_TOKEN, init: RequestInit = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', origin: 'https://ai.robomakers.co.kr' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await handler(
      new Request('https://x.supabase.co/functions/v1/admin', {
        method: 'POST',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
        ...init,
      }),
    );
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  return { db, handler, call };
}

// ---------------------------------------------------------------- transport + auth

Deno.test('OPTIONS: CORS only for the two allowed origins', async () => {
  const { handler } = setup();
  const ok = await handler(new Request('https://x/functions/v1/admin', { method: 'OPTIONS', headers: { origin: 'http://localhost:8888' } }));
  assertEquals(ok.status, 204);
  assertEquals(ok.headers.get('access-control-allow-origin'), 'http://localhost:8888');
  const bad = await handler(new Request('https://x/functions/v1/admin', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }));
  assertEquals(bad.headers.get('access-control-allow-origin'), null);
});

Deno.test('GET → 405', async () => {
  const { handler } = setup();
  const r = await handler(new Request('https://x/functions/v1/admin', { method: 'GET' }));
  assertEquals(r.status, 405);
});

Deno.test('no token / bad token → 401', async () => {
  const { call } = setup();
  assertEquals((await call({ action: 'set_active' }, null)).status, 401);
  assertEquals((await call({ action: 'set_active' }, 'nope')).status, 401);
});

Deno.test('student token → 403 forbidden, nothing changes', async () => {
  const { call, db } = setup();
  const r = await call({ action: 'set_active', student_id: STUDENT_ID, active: false }, STUDENT_TOKEN);
  assertEquals(r.status, 403);
  assertEquals(r.body.error, 'forbidden');
  assertEquals(db.students.get(STUDENT_ID)!.active, true);
});

Deno.test('suspended teacher → 403 forbidden', async () => {
  const { call, db } = setup();
  db.students.get(TEACHER_ID)!.active = false;
  const r = await call({ action: 'set_active', student_id: STUDENT_ID, active: false });
  assertEquals(r.status, 403);
  assertEquals(r.body.error, 'forbidden');
});

Deno.test('bad JSON / unknown action → 400', async () => {
  const { call } = setup();
  assertEquals((await call('{not json')).status, 400);
  assertEquals((await call({ action: 'drop_everything' })).status, 400);
  assertEquals((await call([1, 2])).status, 400);
});

// ---------------------------------------------------------------- create_students

Deno.test('create_students: upper-cases codes, internal email, 6-digit PINs, class created once', async () => {
  const { call, db } = setup(['012345', '987654']);
  const r = await call({
    action: 'create_students',
    rows: [
      { code: 'rm27-01', nickname: '번개', class_name: '2027 겨울반', grade_group: 'elem' },
      { code: ' RM27-02 ', nickname: '구름', class_name: '2027 겨울반', grade_group: 'middle' },
    ],
  });
  assertEquals(r.status, 200);
  assertEquals(r.body, [{ code: 'RM27-01', pin: '012345' }, { code: 'RM27-02', pin: '987654' }]);
  const users = [...db.authUsers.values()];
  const u1 = users.find((u) => u.email === 'rm27-01@students.robomakers.co.kr')!;
  assertEquals(u1.password, '012345');
  assert(users.some((u) => u.email === 'rm27-02@students.robomakers.co.kr' && u.password === '987654'));
  const rows = [...db.students.values()].filter((s) => s.code?.startsWith('RM27-0'));
  assertEquals(rows.length, 2);
  const classIds = new Set(rows.map((s) => s.class_id));
  assertEquals(classIds.size, 1);
  assertEquals(db.classes.get([...classIds][0]!)!.name, '2027 겨울반');
  const s1 = rows.find((s) => s.code === 'RM27-01')!;
  assertEquals([s1.nickname, s1.grade_group, s1.role, s1.active, s1.consent_on], ['번개', 'elem', 'student', true, null]);
});

Deno.test('create_students: real PINs are 6 digits', async () => {
  const { call } = setup();
  const r = await call({ action: 'create_students', rows: [{ code: 'RM27-10', nickname: 'a', class_name: 'x', grade_group: 'high' }] });
  assertEquals(r.status, 200);
  assertMatch(r.body[0].pin, /^\d{6}$/);
});

Deno.test('create_students: existing code (students row or auth email or same batch) → exists', async () => {
  const { call, db } = setup(['111111']);
  // auth user with this email whose id already has a students row under another code
  db.authUsers.set(STUDENT_ID, { email: 'rm27-50@students.robomakers.co.kr', password: '111111' });
  const r = await call({
    action: 'create_students',
    rows: [
      { code: 'rm27-90', nickname: 'a', class_name: 'c', grade_group: 'elem' }, // students row exists
      { code: 'RM27-50', nickname: 'b', class_name: 'c', grade_group: 'elem' }, // auth email taken by a student
      { code: 'RM27-51', nickname: 'c', class_name: 'c', grade_group: 'elem' },
      { code: 'rm27-51', nickname: 'd', class_name: 'c', grade_group: 'elem' }, // duplicate in batch
    ],
  });
  assertEquals(r.status, 200);
  assertEquals(r.body, [
    { code: 'RM27-90', error: 'exists' },
    { code: 'RM27-50', error: 'exists' },
    { code: 'RM27-51', pin: '111111' },
    { code: 'RM27-51', error: 'exists' },
  ]);
  assertEquals(db.authUsers.get(STUDENT_ID)!.password, '111111'); // never touched
  assertEquals(db.calls.filter((c) => c.startsWith('createAuth:rm27-90')).length, 0);
  assertEquals(db.students.get(STUDENT_ID)!.code, 'RM27-90');
});

Deno.test('create_students: invalid codes / fields → invalid, no account created', async () => {
  const { call, db } = setup(['222222']);
  const before = db.authUsers.size;
  const r = await call({
    action: 'create_students',
    rows: [
      { code: 'ab', nickname: 'a', class_name: 'c', grade_group: 'elem' },
      { code: 'RM 27', nickname: 'a', class_name: 'c', grade_group: 'elem' },
      { code: '한글코드', nickname: 'a', class_name: 'c', grade_group: 'elem' },
      { code: 'A'.repeat(21), nickname: 'a', class_name: 'c', grade_group: 'elem' },
      { code: 'RM27_01', nickname: 'a', class_name: 'c', grade_group: 'elem' },
      { code: 42, nickname: 'a', class_name: 'c', grade_group: 'elem' },
      'not a row',
      { code: 'RM27-20', nickname: 5, class_name: 'c', grade_group: 'elem' },
      { code: 'RM27-21', nickname: 'a'.repeat(31), class_name: 'c', grade_group: 'elem' },
    ],
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.length, 9);
  for (const x of r.body) assertEquals(x.error, 'invalid');
  assertEquals(r.body[0].code, 'AB');
  assertEquals(r.body[5].code, '');
  assertEquals(db.authUsers.size, before);
});

Deno.test('create_students: grade_group must be elem|middle|high', async () => {
  const { call, db } = setup(['333333']);
  const r = await call({
    action: 'create_students',
    rows: [
      { code: 'RM27-30', nickname: 'a', class_name: 'c', grade_group: 'college' },
      { code: 'RM27-31', nickname: 'a', class_name: 'c' },
      { code: 'RM27-32', nickname: 'a', class_name: 'c', grade_group: 'high' },
    ],
  });
  assertEquals(r.body, [
    { code: 'RM27-30', error: 'invalid' },
    { code: 'RM27-31', error: 'invalid' },
    { code: 'RM27-32', pin: '333333' },
  ]);
  assert(![...db.authUsers.values()].some((u) => u.email.startsWith('rm27-30') || u.email.startsWith('rm27-31')));
});

Deno.test('create_students: no class_name → class_id null', async () => {
  const { call, db } = setup(['444444']);
  const r = await call({ action: 'create_students', rows: [{ code: 'RM27-40', nickname: 'a', grade_group: 'elem' }] });
  assertEquals(r.body, [{ code: 'RM27-40', pin: '444444' }]);
  assertEquals([...db.students.values()].find((s) => s.code === 'RM27-40')!.class_id, null);
});

Deno.test('create_students: more than 60 rows → 400 too_many, nothing created; 60 is fine', async () => {
  const { call, db } = setup();
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ code: `B-${String(i).padStart(3, '0')}`, nickname: 'a', class_name: 'c', grade_group: 'elem' }));
  const before = db.authUsers.size;
  const r = await call({ action: 'create_students', rows: rows(61) });
  assertEquals(r.status, 400);
  assertEquals(r.body.error, 'too_many');
  assertEquals(db.authUsers.size, before);
  const ok = await call({ action: 'create_students', rows: rows(60) });
  assertEquals(ok.status, 200);
  assertEquals(ok.body.filter((x: { pin?: string }) => x.pin).length, 60);
  assertEquals((await call({ action: 'create_students', rows: [] })).status, 400);
  assertEquals((await call({ action: 'create_students', rows: 'x' })).status, 400);
});

Deno.test('create_students: students insert fails → auth user deleted (no orphan), next rows still run', async () => {
  const { call, db } = setup(['555555']);
  db.failInsertStudent = 'throw';
  const r = await call({
    action: 'create_students',
    rows: [{ code: 'RM27-60', nickname: 'a', class_name: 'c', grade_group: 'elem' }],
  });
  assertEquals(r.status, 200);
  assertEquals(r.body, [{ code: 'RM27-60', error: 'server' }]);
  assertEquals(db.deletedAuth.length, 1);
  assert(![...db.authUsers.values()].some((u) => u.email.startsWith('rm27-60')));

  db.failInsertStudent = 'exists'; // lost a race on the code
  const r2 = await call({
    action: 'create_students',
    rows: [{ code: 'RM27-61', nickname: 'a', class_name: 'c', grade_group: 'elem' }],
  });
  assertEquals(r2.body, [{ code: 'RM27-61', error: 'exists' }]);
  assertEquals(db.deletedAuth.length, 2);
  assert(![...db.authUsers.values()].some((u) => u.email.startsWith('rm27-61')));

  db.failInsertStudent = null;
  const r3 = await call({
    action: 'create_students',
    rows: [{ code: 'RM27-62', nickname: 'a', class_name: 'c', grade_group: 'elem' }],
  });
  assertEquals(r3.body, [{ code: 'RM27-62', pin: '555555' }]);
});

Deno.test('create_students: auth user without students row (earlier orphan) is recovered', async () => {
  const { call, db } = setup(['246802']);
  const ORPHAN = '99999999-0000-4000-8000-0000000000ff';
  db.authUsers.set(ORPHAN, { email: 'rm27-70@students.robomakers.co.kr', password: 'old' });
  const r = await call({ action: 'create_students', rows: [{ code: 'RM27-70', nickname: '복구', class_name: 'c', grade_group: 'high' }] });
  assertEquals(r.body, [{ code: 'RM27-70', pin: '246802' }]);
  const row = db.students.get(ORPHAN)!;
  assertEquals([row.code, row.nickname, row.grade_group, row.role, row.active], ['RM27-70', '복구', 'high', 'student', true]);
  assertEquals(db.authUsers.get(ORPHAN)!.password, '246802');
  assertEquals(db.revoked, [ORPHAN]); // sessions opened with the old password end
  assertEquals(db.deletedAuth, []); // the pre-existing auth user is never deleted
});

Deno.test('create_students: recovery that cannot set the PIN → server, row kept for reset_pin', async () => {
  const { call, db } = setup(['246802']);
  const ORPHAN = '99999999-0000-4000-8000-0000000000fe';
  db.authUsers.set(ORPHAN, { email: 'rm27-71@students.robomakers.co.kr', password: 'old' });
  db.failSetPassword = true;
  const r = await call({ action: 'create_students', rows: [{ code: 'RM27-71', grade_group: 'elem' }] });
  assertEquals(r.body, [{ code: 'RM27-71', error: 'server' }]);
  assertEquals(db.authUsers.get(ORPHAN)!.password, 'old');
  assertEquals(db.deletedAuth, []);
});

Deno.test('randomPin: 6 digits with leading zeros, no modulo bias (rejects the top range)', () => {
  const seq = [4294967295, 42]; // first value is in the rejected tail
  let i = 0;
  const pin = randomPin((a) => {
    a[0] = seq[i++];
    return a;
  });
  assertEquals(pin, '000042');
  assertEquals(i, 2);
  for (let k = 0; k < 50; k++) assertMatch(randomPin(), /^\d{6}$/);
});

// ---------------------------------------------------------------- reset_pin

Deno.test('reset_pin: new 6-digit PIN set as password, sessions revoked', async () => {
  const { call, db } = setup();
  const r = await call({ action: 'reset_pin', student_id: STUDENT_ID });
  assertEquals(r.status, 200);
  assertMatch(r.body.pin, /^\d{6}$/);
  assertEquals(db.authUsers.get(STUDENT_ID)!.password, r.body.pin);
  assertEquals(db.revoked, [STUDENT_ID, STUDENT_ID]); // before and after the change
  assertEquals(r.body.warning, undefined);
});

Deno.test('reset_pin: revoke fails before the change → 500, PIN unchanged', async () => {
  const { call, db } = setup();
  db.failRevoke = 1;
  const r = await call({ action: 'reset_pin', student_id: STUDENT_ID });
  assertEquals(r.status, 500);
  assertEquals(db.authUsers.get(STUDENT_ID)!.password, '111111');
});

Deno.test('reset_pin: revoke fails after the change → PIN still returned, with a warning', async () => {
  const { call, db } = setup();
  db.failRevoke = 2; // second call fails
  const r = await call({ action: 'reset_pin', student_id: STUDENT_ID });
  assertEquals(r.status, 200);
  assertEquals(db.authUsers.get(STUDENT_ID)!.password, r.body.pin);
  assertEquals(r.body.warning, 'sessions_not_revoked');
});

Deno.test('reset_pin: bad id → 400; unknown or teacher → 404, nothing changed', async () => {
  const { call, db } = setup();
  assertEquals((await call({ action: 'reset_pin', student_id: 'nope' })).status, 400);
  assertEquals((await call({ action: 'reset_pin', student_id: OTHER_ID })).status, 404);
  assertEquals((await call({ action: 'reset_pin', student_id: TEACHER_ID })).status, 404);
  assertEquals(db.authUsers.get(TEACHER_ID)!.password, 'secret');
  assertEquals(db.revoked, []);
});

// ---------------------------------------------------------------- delete_student

Deno.test('delete_student: queues figures, deletes the auth user (row cascades)', async () => {
  const { call, db } = setup();
  const r = await call({ action: 'delete_student', student_id: STUDENT_ID });
  assertEquals(r.status, 200);
  assertEquals(r.body, { ok: true });
  assertEquals(db.deletedAuth, [STUDENT_ID]);
  assertEquals(db.students.has(STUDENT_ID), false);
  assertEquals(db.queue, [STUDENT_ID]);
});

Deno.test('delete_student: teacher / unknown → 404, bad id → 400, student token → 403; nothing deleted', async () => {
  const { call, db } = setup();
  assertEquals((await call({ action: 'delete_student', student_id: TEACHER_ID })).status, 404);
  assertEquals((await call({ action: 'delete_student', student_id: OTHER_ID })).status, 404);
  assertEquals((await call({ action: 'delete_student', student_id: 'x' })).status, 400);
  assertEquals((await call({ action: 'delete_student', student_id: STUDENT_ID }, STUDENT_TOKEN)).status, 403);
  assertEquals(db.deletedAuth, []);
  assertEquals(db.queue, []);
});

Deno.test('delete_student: auth delete fails → 500, queue entry withdrawn (figures of a live student stay)', async () => {
  const { call, db } = setup();
  db.failDeleteAuth = true;
  const r = await call({ action: 'delete_student', student_id: STUDENT_ID });
  assertEquals(r.status, 500);
  assertEquals(db.queue, []);
  assertEquals(db.students.has(STUDENT_ID), true);
});

// ---------------------------------------------------------------- set_*

Deno.test('set_active: boolean only; updates; unknown student → 404', async () => {
  const { call, db } = setup();
  assertEquals((await call({ action: 'set_active', student_id: STUDENT_ID, active: 'no' })).status, 400);
  const r = await call({ action: 'set_active', student_id: STUDENT_ID, active: false });
  assertEquals(r.status, 200);
  assertEquals(r.body, { ok: true });
  assertEquals(db.students.get(STUDENT_ID)!.active, false);
  assertEquals((await call({ action: 'set_active', student_id: OTHER_ID, active: true })).status, 404);
  assertEquals((await call({ action: 'set_active', student_id: TEACHER_ID, active: false })).status, 404);
  assertEquals(db.students.get(TEACHER_ID)!.active, true);
});

Deno.test('set_consent: YYYY-MM-DD (real date) or null', async () => {
  const { call, db } = setup();
  for (const bad of ['2026-13-01', '2026-02-30', '2026-1-1', 'yesterday', 20261201]) {
    assertEquals((await call({ action: 'set_consent', student_id: STUDENT_ID, consent_on: bad })).status, 400, String(bad));
  }
  assertEquals((await call({ action: 'set_consent', student_id: STUDENT_ID })).status, 400);
  assertEquals((await call({ action: 'set_consent', student_id: STUDENT_ID, consent_on: '2026-12-10' })).status, 200);
  assertEquals(db.students.get(STUDENT_ID)!.consent_on, '2026-12-10');
  assertEquals((await call({ action: 'set_consent', student_id: STUDENT_ID, consent_on: null })).status, 200);
  assertEquals(db.students.get(STUDENT_ID)!.consent_on, null);
});

Deno.test('set_limits: null or {feature: integer ≥ 0}', async () => {
  const { call, db } = setup();
  for (const bad of [{ robot_code: -1 }, { robot_code: 1.5 }, { foo: 1 }, { invent: '3' }, [1], 'x']) {
    assertEquals((await call({ action: 'set_limits', student_id: STUDENT_ID, daily_limits: bad })).status, 400, JSON.stringify(bad));
  }
  assertEquals((await call({ action: 'set_limits', student_id: STUDENT_ID })).status, 400);
  assertEquals((await call({ action: 'set_limits', student_id: STUDENT_ID, daily_limits: { robot_code: 0, invent: 5 } })).status, 200);
  assertEquals(db.students.get(STUDENT_ID)!.daily_limits, { robot_code: 0, invent: 5 });
  assertEquals((await call({ action: 'set_limits', student_id: STUDENT_ID, daily_limits: null })).status, 200);
  assertEquals(db.students.get(STUDENT_ID)!.daily_limits, null);
});

Deno.test('set_class_end: date or null; bad → 400; unknown class → 404', async () => {
  const { call, db } = setup();
  assertEquals((await call({ action: 'set_class_end', class_id: CLASS_ID, project_end_date: '2027-02-31' })).status, 400);
  assertEquals((await call({ action: 'set_class_end', class_id: 'x', project_end_date: '2027-02-28' })).status, 400);
  assertEquals((await call({ action: 'set_class_end', class_id: CLASS_ID })).status, 400);
  assertEquals((await call({ action: 'set_class_end', class_id: CLASS_ID, project_end_date: '2027-02-28' })).status, 200);
  assertEquals(db.classes.get(CLASS_ID)!.project_end_date, '2027-02-28');
  assertEquals((await call({ action: 'set_class_end', class_id: CLASS_ID, project_end_date: null })).status, 200);
  assertEquals(db.classes.get(CLASS_ID)!.project_end_date, null);
  assertEquals((await call({ action: 'set_class_end', class_id: OTHER_ID, project_end_date: null })).status, 404);
});

// ---------------------------------------------------------------- update_settings

Deno.test('update_settings: merges validated keys, keeps the rest', async () => {
  const { call, db } = setup();
  db.settings.budget_alert_sent_month = '2026-11';
  const r = await call({
    action: 'update_settings',
    patch: {
      daily_limits: { invent: 10 },
      hours: { start: 8, end: 22 },
      monthly_budget_usd: 55.5,
      max_input_chars: 20000,
      models: { sonnet: 'claude-sonnet-6' },
    },
  });
  assertEquals(r.status, 200);
  assertEquals(db.settings.daily_limits, { invent: 10, robot_chat: 60, robot_code: 15 });
  assertEquals(db.settings.hours, { start: 8, end: 22 });
  assertEquals(db.settings.monthly_budget_usd, 55.5);
  assertEquals(db.settings.max_input_chars, 20000);
  assertEquals(db.settings.models, { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-6' });
  assertEquals(db.settings.budget_alert_sent_month, '2026-11');
  assertEquals(r.body.settings.hours, { start: 8, end: 22 });
});

Deno.test('update_settings: invalid values / keys → 400, nothing written', async () => {
  const { call, db } = setup();
  const before = structuredClone(db.settings);
  const bads: unknown[] = [
    { hours: { start: 22, end: 8 } },
    { hours: { start: 8, end: 8 } },
    { hours: { end: 25 } },
    { hours: { start: -1 } },
    { hours: { start: 7.5 } },
    { hours: { start: 23 } }, // 23 < end 23 fails
    { daily_limits: { invent: -1 } },
    { daily_limits: { teleport: 3 } },
    { daily_limits: 5 },
    { monthly_budget_usd: -1 },
    { monthly_budget_usd: 'lots' },
    { max_input_chars: 999 },
    { max_input_chars: 50001 },
    { models: { haiku: '' } },
    { models: { haiku: 5 } },
    { models: { opus: 'x' } },
    { budget_alert_sent_month: null },
    { colour: 'red' },
    {},
    'x',
    null,
  ];
  for (const patch of bads) {
    const r = await call({ action: 'update_settings', patch });
    assertEquals(r.status, 400, JSON.stringify(patch));
  }
  assertEquals(db.settings, before);
});

Deno.test('update_settings: concurrent budget-alert claim → retried, alert month kept', async () => {
  const { call, db } = setup();
  db.casFailures = 1;
  const r = await call({ action: 'update_settings', patch: { monthly_budget_usd: 50 } });
  assertEquals(r.status, 200);
  assertEquals(db.settings.monthly_budget_usd, 50);
  assertEquals(db.settings.budget_alert_sent_month, '2026-12');
});

// ---------------------------------------------------------------- review_flag

Deno.test('review_flag: marks reviewed; missing → 404; bad id → 400', async () => {
  const { call, db } = setup();
  assertEquals((await call({ action: 'review_flag', flag_id: 7 })).status, 200);
  assertEquals(db.flags.get(7)!.reviewed, true);
  assertEquals((await call({ action: 'review_flag', flag_id: '7' })).status, 200);
  assertEquals((await call({ action: 'review_flag', flag_id: 8 })).status, 404);
  for (const bad of [0, -1, 1.5, 'abc', null]) {
    assertEquals((await call({ action: 'review_flag', flag_id: bad })).status, 400, String(bad));
  }
});

// ---------------------------------------------------------------- purge_storage

Deno.test('purge_storage: removes every file under each queued student folder, clears the queue', async () => {
  const { call, db } = setup();
  const S1 = '33333333-0000-4000-8000-000000000001';
  const S2 = '33333333-0000-4000-8000-000000000002';
  const S3 = '33333333-0000-4000-8000-000000000003';
  db.queue = [S1, S2];
  db.files = new Set([
    `${S1}/inv1/img.jpg`,
    `${S1}/inv1/sImg.jpg`,
    `${S1}/inv2/img.jpg`,
    `${S3}/inv9/img.jpg`, // not queued
    `${S1}x/inv/img.jpg`, // prefix look-alike, not S1's folder
  ]);
  const r = await call({ action: 'purge_storage' });
  assertEquals(r.status, 200);
  assertEquals(r.body, { students: 2, removed: 3 });
  assertEquals(db.queue, []);
  assertEquals([...db.files].sort(), [`${S1}x/inv/img.jpg`, `${S3}/inv9/img.jpg`]);
});

Deno.test('purge_storage: storage failure keeps the student queued', async () => {
  const { call, db } = setup();
  const S1 = '33333333-0000-4000-8000-000000000001';
  db.queue = [S1];
  db.files = new Set([`${S1}/inv1/img.jpg`]);
  db.failRemove = true;
  const r = await call({ action: 'purge_storage' });
  assertEquals(r.status, 500);
  assertEquals(db.queue, [S1]);
});

Deno.test('purge_storage: also clears submissions (flat files only), counts both buckets', async () => {
  const { call, db } = setup();
  const S1 = '33333333-0000-4000-8000-000000000001';
  const S2 = '33333333-0000-4000-8000-000000000002';
  db.queue = [S1, S2];
  db.files = new Set([`${S1}/inv1/img.jpg`]);
  db.subFiles = new Set([`${S1}/a.pdf`, `${S1}/b.png`, `${S2}/c.zip`, `${S2}/sub/deep.txt`, `${S1}x/d.pdf`]);
  const r = await call({ action: 'purge_storage' });
  assertEquals(r.status, 200);
  assertEquals(r.body, { students: 2, removed: 4 });
  assertEquals(db.queue, []);
  assertEquals([...db.files], []);
  assertEquals([...db.subFiles].sort(), [`${S1}x/d.pdf`, `${S2}/sub/deep.txt`]);
});

Deno.test('purge_storage: submissions-only student is purged', async () => {
  const { call, db } = setup();
  const S1 = '33333333-0000-4000-8000-000000000001';
  db.queue = [S1];
  db.subFiles = new Set([`${S1}/a.pdf`]);
  const r = await call({ action: 'purge_storage' });
  assertEquals(r.body, { students: 1, removed: 1 });
  assertEquals(db.queue, []);
});

Deno.test('purge_storage: submissions removal failure keeps the student queued', async () => {
  const { call, db } = setup();
  const S1 = '33333333-0000-4000-8000-000000000001';
  db.queue = [S1];
  db.files = new Set([`${S1}/inv1/img.jpg`]);
  db.subFiles = new Set([`${S1}/a.pdf`]);
  db.failRemoveIn.add('submissions');
  const r = await call({ action: 'purge_storage' });
  assertEquals(r.status, 500);
  assertEquals(db.queue, [S1]);
});

Deno.test('purge_storage: figures removal failure keeps the student queued even with submissions', async () => {
  const { call, db } = setup();
  const S1 = '33333333-0000-4000-8000-000000000001';
  db.queue = [S1];
  db.files = new Set([`${S1}/inv1/img.jpg`]);
  db.subFiles = new Set([`${S1}/a.pdf`]);
  db.failRemoveIn.add('figures');
  const r = await call({ action: 'purge_storage' });
  assertEquals(r.status, 500);
  assertEquals(db.queue, [S1]);
});

Deno.test('purge_storage: student token → 403', async () => {
  const { call, db } = setup();
  db.queue = ['33333333-0000-4000-8000-000000000001'];
  assertEquals((await call({ action: 'purge_storage' }, STUDENT_TOKEN)).status, 403);
  assertEquals(db.queue.length, 1);
});
