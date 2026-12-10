// Stub of /app.js for the submit smoke: fake storage + submissions table that record every call.
// Test knobs (set before load via addInitScript): window.__cfg = { consent: bool, grade: 'elem'|..., rows: [...], insertError: msg }
const cfg = window.__cfg || {};
const T = window.__t = { calls: [], rows: (cfg.rows || []).map((r) => ({ ...r })), uploads: 0, inserts: 0 };
const log = (...a) => T.calls.push(a);
let n = 0;
function table() {
  const st = { op: 'select', filt: {} };
  const o = {
    select() { return o; },
    order() { return o; },
    eq(k, v) { st.filt[k] = v; return o; },
    insert(row) { st.op = 'insert'; st.row = row; return o; },
    delete() { st.op = 'delete'; return o; },
    then(res, rej) {
      return (async () => {
        if (st.op === 'insert') {
          log('insert', JSON.parse(JSON.stringify(st.row)));
          T.inserts++;
          if (cfg.insertError) return { data: null, error: { message: cfg.insertError, code: 'P0001' } };
          T.rows.unshift({ id: 'r' + (++n), created_at: '2026-12-11T01:00:00Z', ...st.row });
          return { data: null, error: null };
        }
        if (st.op === 'delete') {
          log('delete', st.filt);
          T.rows = T.rows.filter((r) => r.id !== st.filt.id);
          return { data: null, error: null };
        }
        log('select');
        if (cfg.reloadError && T.inserts > 0) return { data: null, error: { message: 'down' } };
        return { data: T.rows.map((r) => ({ ...r })), error: null };
      })().then(res, rej);
    },
  };
  return o;
}
export const sb = {
  from(name) { log('from', name); return table(); },
  storage: {
    from(bucket) {
      return {
        async upload(path, file, opts) {
          log('upload', bucket, path, file.name, file.size, opts);
          T.uploads++;
          if (cfg.uploadSlow) await new Promise((r) => setTimeout(r, cfg.uploadSlow));
          return { data: { path }, error: null };
        },
        async remove(paths) { log('remove', bucket, paths); if (cfg.removeError) return { data: null, error: { message: 'rm failed' } }; return { data: [], error: null }; },
        async createSignedUrl(path, secs, opts) { log('signed', bucket, path, secs, opts); return { data: { signedUrl: '/__dl/file' }, error: null }; },
      };
    },
  },
};
export async function requireStudent() {
  return { id: '11111111-1111-4111-8111-111111111111', role: 'student', active: true, grade_group: cfg.grade || 'elem', consent_on: cfg.consent === false ? null : '2026-09-01' };
}
export async function logout() { window.__loggedOut = true; }
