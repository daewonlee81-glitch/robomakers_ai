// POST /functions/v1/admin — teacher-only account management, body {action, ...}.
// All I/O goes through the injected AdminDb so the handler is testable without network.
import type { AdminDb, NewStudent, StorageBucket, StudentPatch } from '../_shared/admin_db.ts';
import { mergeSettings } from '../_shared/db.ts';
import type { GradeGroup, Settings } from '../_shared/types.ts';

export type AdminDeps = {
  db: AdminDb;
  /** PIN generator (default: randomPin()). */
  pin?: () => string;
};

const ALLOWED_ORIGINS = new Set(['https://ai.robomakers.co.kr', 'http://localhost:8888']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_RE = /^[A-Z0-9-]{3,20}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const GRADES: readonly GradeGroup[] = ['elem', 'middle', 'high'];
const LIMIT_KEYS = ['invent', 'robot_chat', 'robot_code'] as const;
const MAX_ROWS = 60;
const MAX_NICKNAME = 30;
const MAX_CLASS_NAME = 50;
const MAX_MODEL_ID = 100;
const STUDENT_EMAIL_DOMAIN = 'students.robomakers.co.kr';
const PURGE_BATCH = 20;
const CAS_TRIES = 3;

const MSG = {
  auth: '다시 로그인해 주세요.',
  forbidden: '강사만 쓸 수 있어요.',
  bad_request: '요청 내용이 올바르지 않아요.',
  too_many: `한 번에 ${MAX_ROWS}명까지 만들 수 있어요.`,
  not_found: '찾을 수 없어요. 새로고침한 뒤 다시 해 보세요.',
  server: '잠시 문제가 생겼어요. 다시 해 보세요.',
  method: '허용되지 않는 요청이에요.',
};

class BadRequest extends Error {}

/** Uniform 6-digit PIN (leading zeros allowed) from crypto.getRandomValues, without modulo bias. */
export function randomPin(
  fill: (a: Uint32Array) => Uint32Array = (a) => crypto.getRandomValues(a),
): string {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  for (;;) {
    const v = fill(buf)[0];
    if (v < limit) return String(v % 1_000_000).padStart(6, '0');
  }
}

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { Vary: 'Origin' };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'authorization, apikey, content-type, x-client-info';
    h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function isDate(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = DATE_RE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function uuidField(b: Record<string, unknown>, key: string): string {
  const v = b[key];
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new BadRequest(key);
  return v.toLowerCase();
}

/** daily_limits: null or an object of known features → non-negative integers. */
function parseLimits(v: unknown, partialOk: boolean): Record<string, number> | null | undefined {
  if (v === null) return null;
  if (!isObject(v)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!(LIMIT_KEYS as readonly string[]).includes(k) || !isNonNegInt(x)) return undefined;
    out[k] = x;
  }
  if (!partialOk && Object.keys(out).length === 0) return undefined;
  return out;
}

type CreateResult = { code: string; pin: string } | { code: string; error: 'exists' | 'invalid' | 'server' };

/** Validated update of the settings value; throws BadRequest on any bad key or value. */
function applySettingsPatch(current: Record<string, unknown>, patch: unknown): Record<string, unknown> {
  if (!isObject(patch) || Object.keys(patch).length === 0) throw new BadRequest('patch');
  const base = mergeSettings(current as Partial<Settings>);
  const next: Record<string, unknown> = { ...current };
  for (const [key, val] of Object.entries(patch)) {
    switch (key) {
      case 'daily_limits': {
        const p = parseLimits(val, false);
        if (!p) throw new BadRequest(key);
        next.daily_limits = { ...base.daily_limits, ...p };
        break;
      }
      case 'hours': {
        if (!isObject(val) || Object.keys(val).some((k) => k !== 'start' && k !== 'end')) throw new BadRequest(key);
        const h = { ...base.hours, ...val } as Record<string, unknown>;
        if (!isNonNegInt(h.start) || !isNonNegInt(h.end) || h.end > 24 || h.start >= h.end) throw new BadRequest(key);
        next.hours = { start: h.start, end: h.end };
        break;
      }
      case 'monthly_budget_usd':
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) throw new BadRequest(key);
        next.monthly_budget_usd = val;
        break;
      case 'max_input_chars':
        if (!isNonNegInt(val) || val < 1000 || val > 50000) throw new BadRequest(key);
        next.max_input_chars = val;
        break;
      case 'models': {
        if (!isObject(val) || Object.keys(val).length === 0) throw new BadRequest(key);
        for (const [k, x] of Object.entries(val)) {
          if ((k !== 'haiku' && k !== 'sonnet') || typeof x !== 'string' || !x.trim() || x.length > MAX_MODEL_ID) {
            throw new BadRequest(key);
          }
        }
        next.models = { ...base.models, ...Object.fromEntries(Object.entries(val).map(([k, x]) => [k, (x as string).trim()])) };
        break;
      }
      default:
        throw new BadRequest(key);
    }
  }
  return next;
}

export function createHandler(deps: AdminDeps): (req: Request) => Promise<Response> {
  const { db } = deps;
  const newPin = deps.pin ?? (() => randomPin());

  async function createOne(raw: unknown, classIds: Map<string, string>): Promise<CreateResult> {
    const r = isObject(raw) ? raw : {};
    const code = typeof r.code === 'string' ? r.code.trim().toUpperCase() : '';
    const invalid = { code, error: 'invalid' as const };
    if (!isObject(raw) || !CODE_RE.test(code)) return invalid;
    if (r.nickname !== undefined && r.nickname !== null && typeof r.nickname !== 'string') return invalid;
    const nickname = typeof r.nickname === 'string' ? r.nickname.trim() : '';
    if ([...nickname].length > MAX_NICKNAME) return invalid;
    if (r.class_name !== undefined && r.class_name !== null && typeof r.class_name !== 'string') return invalid;
    const className = typeof r.class_name === 'string' ? r.class_name.trim() : '';
    if ([...className].length > MAX_CLASS_NAME) return invalid;
    if (typeof r.grade_group !== 'string' || !(GRADES as readonly string[]).includes(r.grade_group)) return invalid;
    const grade = r.grade_group as GradeGroup;

    try {
      if (await db.codeExists(code)) return { code, error: 'exists' };
      let classId: string | null = null;
      if (className) {
        classId = classIds.get(className) ?? (await db.classIdByName(className));
        classIds.set(className, classId);
      }
      const pin = newPin();
      const email = `${code.toLowerCase()}@${STUDENT_EMAIL_DOMAIN}`;
      const user = await db.createAuthUser(email, pin);
      if (user === 'exists') return await recover(code, email, pin, nickname, classId, grade);
      const row: NewStudent = { id: user.id, code, nickname, class_id: classId, grade_group: grade };
      let inserted: 'ok' | 'exists';
      try {
        inserted = await db.insertStudent(row);
      } catch (e) {
        await db.deleteAuthUser(user.id).catch((e2) => console.error(`admin: orphan auth user ${user.id}: ${e2?.message ?? e2}`));
        throw e;
      }
      if (inserted === 'exists') {
        await db.deleteAuthUser(user.id).catch((e2) => console.error(`admin: orphan auth user ${user.id}: ${e2?.message ?? e2}`));
        return { code, error: 'exists' };
      }
      return { code, pin };
    } catch (e) {
      // one failed row must not lose the PINs of the rows already created
      console.error(`admin: create ${code}: ${(e as Error)?.message ?? e}`);
      return { code, error: 'server' };
    }
  }

  /** The email is taken but the code has no students row: an auth user left behind (e.g. a
   *  failed clean-up). Attach a students row to it and give it the new PIN. Never touches an
   *  auth user that already has a students row (teacher or another student). */
  async function recover(
    code: string,
    email: string,
    pin: string,
    nickname: string,
    classId: string | null,
    grade: GradeGroup,
  ): Promise<CreateResult> {
    const id = await db.authUserIdByEmail(email);
    if (!id || (await db.getStudent(id))) return { code, error: 'exists' };
    // the row first: a unique violation (lost race) leaves the auth user untouched
    if ((await db.insertStudent({ id, code, nickname, class_id: classId, grade_group: grade })) === 'exists') {
      return { code, error: 'exists' };
    }
    await db.setPassword(id, pin); // throws → 'server'; the row exists, so reset_pin can fix it
    await db.revokeSessions(id).catch((e) => console.error(`admin: revoke on recovery ${id}: ${e?.message ?? e}`));
    return { code, pin };
  }

  async function listAll(bucket: StorageBucket, prefix: string, depth: number): Promise<string[]> {
    const out: string[] = [];
    for (const e of await db.listObjects(bucket, prefix)) {
      const path = `${prefix}/${e.name}`;
      if (!e.folder) out.push(path);
      else if (depth > 0) out.push(...(await listAll(bucket, path, depth - 1)));
    }
    return out;
  }

  async function run(action: unknown, b: Record<string, unknown>, cors: Record<string, string>): Promise<Response> {
    const ok = () => json(200, { ok: true }, cors);
    const notFound = () => json(404, { error: 'not_found', message: MSG.not_found }, cors);

    switch (action) {
      case 'create_students': {
        if (!Array.isArray(b.rows) || b.rows.length === 0) throw new BadRequest('rows');
        if (b.rows.length > MAX_ROWS) return json(400, { error: 'too_many', message: MSG.too_many }, cors);
        const classIds = new Map<string, string>();
        const results: CreateResult[] = [];
        for (const row of b.rows) results.push(await createOne(row, classIds)); // sequential: in-batch duplicates
        return json(200, results, cors);
      }
      case 'reset_pin': {
        const id = uuidField(b, 'student_id');
        const s = await db.getStudent(id);
        if (!s || s.role !== 'student') return notFound();
        // Old tokens must fail auth.getUser from now on (Review Focus 5). Revoke first: if that
        // fails the PIN is left unchanged (500). Revoke again after the change to close the gap
        // in which the old PIN could still open a session; the PIN is already set by then, so a
        // failure there is reported with the PIN instead of losing it.
        await db.revokeSessions(id);
        const pin = newPin();
        await db.setPassword(id, pin);
        try {
          await db.revokeSessions(id);
        } catch (e) {
          console.error(`admin: revoke after reset ${id}: ${(e as Error)?.message ?? e}`);
          return json(200, { pin, warning: 'sessions_not_revoked' }, cors);
        }
        return json(200, { pin }, cors);
      }
      case 'delete_student': {
        const id = uuidField(b, 'student_id');
        const s = await db.getStudent(id);
        if (!s || s.role !== 'student') return notFound();
        // queue first so the figures are removed by purge_storage; withdraw it if the delete fails
        await db.queuePurge(id);
        try {
          await db.deleteAuthUser(id); // students row cascades; messages/flags keep student_id null (0002)
        } catch (e) {
          await db.dequeue(id).catch((e2) => console.error(`admin: dequeue ${id}: ${e2?.message ?? e2}`));
          throw e;
        }
        return ok();
      }
      case 'set_active': {
        const id = uuidField(b, 'student_id');
        if (typeof b.active !== 'boolean') throw new BadRequest('active');
        return (await db.updateStudent(id, { active: b.active })) ? ok() : notFound();
      }
      case 'set_consent': {
        const id = uuidField(b, 'student_id');
        if (b.consent_on !== null && !isDate(b.consent_on)) throw new BadRequest('consent_on');
        return (await db.updateStudent(id, { consent_on: b.consent_on as string | null })) ? ok() : notFound();
      }
      case 'set_limits': {
        const id = uuidField(b, 'student_id');
        const limits = parseLimits(b.daily_limits, true);
        if (limits === undefined) throw new BadRequest('daily_limits');
        const patch: StudentPatch = { daily_limits: limits };
        return (await db.updateStudent(id, patch)) ? ok() : notFound();
      }
      case 'set_class_end': {
        const id = uuidField(b, 'class_id');
        if (b.project_end_date !== null && !isDate(b.project_end_date)) throw new BadRequest('project_end_date');
        return (await db.updateClassEnd(id, b.project_end_date as string | null)) ? ok() : notFound();
      }
      case 'update_settings': {
        for (let i = 0; i < CAS_TRIES; i++) {
          const cur = await db.getSettingsValue();
          const next = applySettingsPatch(cur, b.patch);
          const alert = typeof cur.budget_alert_sent_month === 'string' ? cur.budget_alert_sent_month : null;
          if (await db.casSettingsValue(alert, next)) return json(200, { settings: mergeSettings(next as Partial<Settings>) }, cors);
        }
        throw new Error('update_settings: settings kept changing');
      }
      case 'review_flag': {
        const v = typeof b.flag_id === 'string' && /^\d+$/.test(b.flag_id) ? Number(b.flag_id) : b.flag_id;
        if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) throw new BadRequest('flag_id');
        return (await db.reviewFlag(v)) ? ok() : notFound();
      }
      case 'purge_storage': {
        let students = 0;
        let removed = 0;
        for (const id of await db.purgeQueue(PURGE_BATCH)) {
          // figures/<student_id>/<invention_id>/<file>; depth 2 also catches stray deeper folders
          // submissions/<student_id>/<uuid>.<ext>: flat, files only. Any removal error throws before dequeue → retried next run.
          const figs = UUID_RE.test(id) ? await listAll('figures', id, 2) : [];
          const subs = UUID_RE.test(id) ? await listAll('submissions', id, 0) : [];
          if (figs.length) await db.removeObjects('figures', figs);
          if (subs.length) await db.removeObjects('submissions', subs);
          await db.dequeue(id);
          students++;
          removed += figs.length + subs.length;
        }
        return json(200, { students, removed }, cors);
      }
      default:
        throw new BadRequest('action');
    }
  }

  async function handlePost(req: Request, cors: Record<string, string>): Promise<Response> {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '');
    if (!m) return json(401, { error: 'auth', message: MSG.auth }, cors);
    const uid = await db.userIdFromJwt(m[1].trim());
    if (!uid) return json(401, { error: 'auth', message: MSG.auth }, cors);
    const me = await db.getStudent(uid);
    if (!me || me.role !== 'teacher' || !me.active) return json(403, { error: 'forbidden', message: MSG.forbidden }, cors);

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return json(400, { error: 'bad_request', message: MSG.bad_request }, cors);
    }
    if (!isObject(raw)) return json(400, { error: 'bad_request', message: MSG.bad_request }, cors);
    try {
      return await run(raw.action, raw, cors);
    } catch (e) {
      if (e instanceof BadRequest) {
        return json(400, { error: 'bad_request', field: e.message, message: MSG.bad_request }, cors);
      }
      throw e;
    }
  }

  return async (req: Request) => {
    const cors = corsHeaders(req.headers.get('origin'));
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json(405, { error: 'method', message: MSG.method }, cors);
    try {
      return await handlePost(req, cors);
    } catch (e) {
      console.error(`admin: unexpected: ${(e as Error)?.stack ?? e}`);
      return json(500, { error: 'server', message: MSG.server }, cors);
    }
  };
}
