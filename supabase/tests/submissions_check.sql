-- Submissions check for robomakers-ai (migration 0004_submissions): bucket `submissions`,
-- table public.submissions (constraints, 20-file trigger), can_submit(), RLS and Storage policies.
-- Runs as one transaction and ends in ROLLBACK. Any failed expectation aborts with
-- 'FAIL <n>: …'. Success = 'ALL SUBMISSIONS CHECKS PASSED'.
-- Local run (throwaway Postgres, see local_mock.sql), from supabase/tests:
--   psql -v ON_ERROR_STOP=1 -f local_mock.sql -f ../migrations/0001_schema.sql \
--        -f ../migrations/0002_hardening.sql -f ../migrations/0003_purge.sql \
--        -f ../migrations/0004_submissions.sql -f submissions_check.sql
-- Storage rows are inserted / read / deleted directly in storage.objects as `authenticated`
-- (as the Storage API does on Supabase), so the storage.objects policies are what is tested.
--
-- Fixed ids (only live inside this transaction):
--   A = student, consent, active      f0000000-0000-4000-8000-00000000000a
--   B = student, consent, active      f0000000-0000-4000-8000-00000000000b
--   C = student, NO consent, active   f0000000-0000-4000-8000-00000000000c
--   I = student, consent, INACTIVE    f0000000-0000-4000-8000-00000000000d
--   T = teacher                       f0000000-0000-4000-8000-00000000000f
--   sessions f5555555-0000-4000-8000-0000000000<same suffix>
--   file uuids 11111111-0000-4000-8000-0000000000xx

begin;

-- ---------------------------------------------------------------- setup (postgres)
insert into auth.users (instance_id, id, aud, role, email) values
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'sub-a@sub-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'sub-b@sub-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'sub-c@sub-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-4000-8000-00000000000d', 'authenticated', 'authenticated', 'sub-i@sub-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-4000-8000-00000000000f', 'authenticated', 'authenticated', 'sub-t@sub-test.invalid');

insert into public.students (id, code, nickname, grade_group, role, active, consent_on) values
  ('f0000000-0000-4000-8000-00000000000a', 'SUB-A', '에이', 'elem', 'student', true, current_date),
  ('f0000000-0000-4000-8000-00000000000b', 'SUB-B', '비', 'middle', 'student', true, current_date),
  ('f0000000-0000-4000-8000-00000000000c', 'SUB-C', '씨', 'elem', 'student', true, null),
  ('f0000000-0000-4000-8000-00000000000d', 'SUB-I', '아이', 'high', 'student', false, current_date),
  ('f0000000-0000-4000-8000-00000000000f', 'SUB-T', '강사', null, 'teacher', true, current_date);

insert into auth.sessions (id, user_id) values
  ('f5555555-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a'),
  ('f5555555-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-00000000000b'),
  ('f5555555-0000-4000-8000-00000000000c', 'f0000000-0000-4000-8000-00000000000c'),
  ('f5555555-0000-4000-8000-00000000000d', 'f0000000-0000-4000-8000-00000000000d'),
  ('f5555555-0000-4000-8000-00000000000f', 'f0000000-0000-4000-8000-00000000000f');

-- B and I already have one file each (object + row)
insert into storage.objects (bucket_id, name) values
  ('submissions', 'f0000000-0000-4000-8000-00000000000b/11111111-0000-4000-8000-0000000000b1.pdf'),
  ('submissions', 'f0000000-0000-4000-8000-00000000000d/11111111-0000-4000-8000-0000000000d1.png');
insert into public.submissions (student_id, path, file_name, ext, size_bytes, memo) values
  ('f0000000-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-00000000000b/11111111-0000-4000-8000-0000000000b1.pdf', 'B 보고서.pdf', 'pdf', 1000, 'B 메모'),
  ('f0000000-0000-4000-8000-00000000000d', 'f0000000-0000-4000-8000-00000000000d/11111111-0000-4000-8000-0000000000d1.png', 'I 사진.png', 'png', 2000, '');

-- ---------------------------------------------------------------- 0. bucket, privileges, constraints (postgres)
do $$
declare n int;
begin
  if (select count(*) from storage.buckets
      where id = 'submissions' and name = 'submissions' and not public
        and file_size_limit = 20971520 and allowed_mime_types is null) <> 1 then
    raise exception 'FAIL 0.1: private bucket submissions (20971520 bytes, any mime) missing';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.submissions'::regclass) then
    raise exception 'FAIL 0.2: RLS not enabled on public.submissions';
  end if;
  if has_table_privilege('anon', 'public.submissions', 'select')
     or has_table_privilege('anon', 'public.submissions', 'insert')
     or has_table_privilege('anon', 'public.submissions', 'delete') then
    raise exception 'FAIL 0.3: anon has privileges on public.submissions';
  end if;
  if not has_table_privilege('authenticated', 'public.submissions', 'select')
     or not has_table_privilege('authenticated', 'public.submissions', 'delete')
     or not has_column_privilege('authenticated', 'public.submissions', 'path', 'insert') then
    raise exception 'FAIL 0.4: authenticated lacks select/insert/delete on public.submissions';
  end if;
  if has_table_privilege('authenticated', 'public.submissions', 'update')
     or has_table_privilege('authenticated', 'public.submissions', 'truncate')
     or has_column_privilege('authenticated', 'public.submissions', 'created_at', 'insert')
     or has_column_privilege('authenticated', 'public.submissions', 'id', 'insert') then
    raise exception 'FAIL 0.5: authenticated may update / set id or created_at on public.submissions';
  end if;
  if has_function_privilege('anon', 'public.can_submit()', 'execute')
     or not has_function_privilege('authenticated', 'public.can_submit()', 'execute') then
    raise exception 'FAIL 0.6: can_submit() must be executable by authenticated only';
  end if;
  if has_function_privilege('anon', 'public.submission_object_count()', 'execute')
     or has_function_privilege('service_role', 'public.submission_object_count()', 'execute')
     or not has_function_privilege('authenticated', 'public.submission_object_count()', 'execute') then
    raise exception 'FAIL 0.6a: submission_object_count() must be executable by authenticated only';
  end if;
  -- no update policy anywhere for submissions (no overwrite / move)
  select count(*) into n from pg_policies
   where (schemaname = 'public' and tablename = 'submissions' and cmd in ('UPDATE', 'ALL'))
      or (schemaname = 'storage' and tablename = 'objects' and cmd in ('UPDATE', 'ALL')
          and (coalesce(qual, '') like '%submissions%' or coalesce(with_check, '') like '%submissions%'));
  if n <> 0 then raise exception 'FAIL 0.7: % update policies for submissions', n; end if;
end $$;

-- constraints hold for every role (checked here as postgres on C)
do $$
declare
  C constant uuid := 'f0000000-0000-4000-8000-00000000000c';
  -- P || <2 hex chars> || '.ext' = C/<36-char uuid>.ext
  P constant text := 'f0000000-0000-4000-8000-00000000000c/11111111-0000-4000-8000-0000000000';
  r record; st text;
begin
  for r in select * from (values
    ('0.10 ext exe',            P || 'c1.exe', 'a.exe', 'exe', 1, ''),
    ('0.11 size 20971521',      P || 'c1.pdf', 'a.pdf', 'pdf', 20971521, ''),
    ('0.12 memo 101 chars',     P || 'c1.pdf', 'a.pdf', 'pdf', 1, repeat('가', 101)),
    ('0.13 empty file name',    P || 'c1.pdf', '', 'pdf', 1, ''),
    ('0.14 file name 201',      P || 'c1.pdf', repeat('가', 197) || '.pdf', 'pdf', 1, ''),
    ('0.15 negative size',      P || 'c1.pdf', 'a.pdf', 'pdf', -1, ''),
    ('0.16 upper-case ext',     P || 'c1.PDF', 'a.PDF', 'PDF', 1, ''),
    ('0.17 path ext mismatch',  P || 'c1.pdf', 'a.png', 'png', 1, ''),
    ('0.18 other student path', 'f0000000-0000-4000-8000-00000000000b/11111111-0000-4000-8000-0000000000c1.pdf', 'a.pdf', 'pdf', 1, ''),
    ('0.19 not a uuid name',    'f0000000-0000-4000-8000-00000000000c/report.pdf', 'a.pdf', 'pdf', 1, ''),
    ('0.20 sub folder',         'f0000000-0000-4000-8000-00000000000c/x/11111111-0000-4000-8000-0000000000c1.pdf', 'a.pdf', 'pdf', 1, ''),
    -- file name must end in the row's ext and be safe to save as-is
    ('0.23 name .exe, ext pdf', P || 'c1.pdf', '숙제.exe', 'pdf', 1, ''),
    ('0.24 name .jpeg, ext jpg', P || 'c1.jpg', 'a.jpeg', 'jpg', 1, ''),
    ('0.25 name without ext',   P || 'c1.pdf', 'pdf', 'pdf', 1, ''),
    ('0.26 U+202E (RLO)',       P || 'c1.pdf', '숙제' || chr(8238) || 'fdp.exe.pdf', 'pdf', 1, ''),
    ('0.27 U+2066 (LRI)',       P || 'c1.pdf', 'a' || chr(8294) || 'b.pdf', 'pdf', 1, ''),
    ('0.28 U+200F (RLM)',       P || 'c1.pdf', 'a' || chr(8207) || 'b.pdf', 'pdf', 1, ''),
    ('0.29 slash',              P || 'c1.pdf', '../a/b.pdf', 'pdf', 1, ''),
    ('0.30 backslash',          P || 'c1.pdf', 'a\b.pdf', 'pdf', 1, ''),
    ('0.31 newline',            P || 'c1.pdf', 'a' || chr(10) || 'b.pdf', 'pdf', 1, ''),
    ('0.32 NUL-like C1 U+0085', P || 'c1.pdf', 'a' || chr(133) || 'b.pdf', 'pdf', 1, ''),
    ('0.33 DEL',                P || 'c1.pdf', 'a' || chr(127) || 'b.pdf', 'pdf', 1, '')
  ) as v(label, path, file_name, ext, size_bytes, memo)
  loop
    st := null;
    begin
      insert into public.submissions (student_id, path, file_name, ext, size_bytes, memo)
      values (C, r.path, r.file_name, r.ext, r.size_bytes, r.memo);
    exception when others then st := sqlstate;
    end;
    if st is distinct from '23514' then
      raise exception 'FAIL %: expected check_violation, got %', r.label, coalesce(st, 'success');
    end if;
  end loop;

  -- boundaries accepted: 20971520 bytes, 100-char memo, 200-char name, every allowed ext
  insert into public.submissions (student_id, path, file_name, ext, size_bytes, memo) values
    (C, P || 'c1.pdf', repeat('가', 196) || '.pdf', 'pdf', 20971520, repeat('가', 100));
  insert into public.submissions (student_id, path, file_name, ext, size_bytes)
  select C, P || (10 + i) || '.' || e, 'f.' || e, e, 0
  from unnest(array['hwp','hwpx','pdf','docx','pptx','jpg','jpeg','png','py','ino','llsp3','sb3']) with ordinality as t(e, i);
  -- upper-case ext in the name is fine (ext column is its lower case); Korean, spaces, ()
  insert into public.submissions (student_id, path, file_name, ext, size_bytes) values
    (C, P || 'c2.pdf', 'a.PDF', 'pdf', 1),
    (C, P || 'c3.hwp', '발명 설명서(최종).hwp', 'hwp', 1),
    (C, P || 'c4.jpeg', '사진 1.JPEG', 'jpeg', 1);
  if (select count(*) from public.submissions where student_id = C) <> 16 then
    raise exception 'FAIL 0.21: boundary / allowed-ext / safe-name rows not all accepted';
  end if;

  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values (C, P || 'c1.pdf', 'dup.pdf', 'pdf', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '23505' then raise exception 'FAIL 0.22: duplicate path → %, expected unique_violation', coalesce(st, 'success'); end if;

  delete from public.submissions where student_id = C;
end $$;

-- ---------------------------------------------------------------- 1. student A (consent, active, live session)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-00000000000a","role":"authenticated","session_id":"f5555555-0000-4000-8000-00000000000a"}', true);

do $$
declare
  n int; st text; nm text; fname text;
  A constant uuid := 'f0000000-0000-4000-8000-00000000000a';
  B constant uuid := 'f0000000-0000-4000-8000-00000000000b';
  PA constant text := 'f0000000-0000-4000-8000-00000000000a/';
  PB constant text := 'f0000000-0000-4000-8000-00000000000b/';
  U1 constant text := '11111111-0000-4000-8000-0000000000a1';
begin
  if auth.uid() is distinct from A then raise exception 'FAIL 1.0: jwt sub not applied'; end if;
  if not public.can_submit() then raise exception 'FAIL 1.1: can_submit() false for an active student with consent'; end if;

  -- storage: upload into own folder with <uuid>.<ext>
  insert into storage.objects (bucket_id, name) values ('submissions', PA || U1 || '.hwp');

  -- storage: into B's folder → refused (Review Focus 1)
  st := null;
  begin
    insert into storage.objects (bucket_id, name) values ('submissions', PB || '11111111-0000-4000-8000-0000000000a2.pdf');
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 1.2: A uploaded into B''s folder (→ %)', coalesce(st, 'success'); end if;

  -- storage: own folder but a name outside the pattern → refused
  foreach nm in array array[
    PA || 'report.pdf',
    PA || '11111111-0000-4000-8000-0000000000a3.exe',
    PA || '11111111-0000-4000-8000-0000000000a3.PDF',
    PA || '11111111-0000-4000-8000-0000000000a3.pdf.exe',
    PA || '11111111-0000-4000-8000-0000000000a3',
    PA || 'x/11111111-0000-4000-8000-0000000000a3.pdf',
    '11111111-0000-4000-8000-0000000000a3.pdf'
  ] loop
    st := null;
    begin
      insert into storage.objects (bucket_id, name) values ('submissions', nm);
    exception when others then st := sqlstate;
    end;
    if st is distinct from '42501' then raise exception 'FAIL 1.3: A uploaded % (→ %)', nm, coalesce(st, 'success'); end if;
  end loop;

  -- storage: reads own folder only
  select count(*) into n from storage.objects where bucket_id = 'submissions' and name like PA || '%';
  if n <> 1 then raise exception 'FAIL 1.4: A sees % own submissions objects, expected 1', n; end if;
  select count(*) into n from storage.objects where bucket_id = 'submissions' and name not like PA || '%';
  if n <> 0 then raise exception 'FAIL 1.5: A sees % other submissions objects', n; end if;

  -- storage: no update (no overwrite, no move into B's folder)
  update storage.objects set metadata = '{"x":1}' where bucket_id = 'submissions' and name = PA || U1 || '.hwp';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 1.6: A updated own submissions object'; end if;
  update storage.objects set name = PB || U1 || '.hwp' where bucket_id = 'submissions' and name = PA || U1 || '.hwp';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 1.7: A moved own object'; end if;

  -- table: own row with a Korean / space / parenthesis name, read back unchanged (Review Focus 4)
  insert into public.submissions (student_id, path, file_name, ext, size_bytes, memo)
  values (A, PA || U1 || '.hwp', '발명 설명서(최종).hwp', 'hwp', 12345, '처음 낸 파일');
  select file_name into fname from public.submissions where path = PA || U1 || '.hwp';
  if fname is distinct from '발명 설명서(최종).hwp' then raise exception 'FAIL 1.8: file name read back as %', fname; end if;

  -- table: rows for B / paths in B's folder / mismatched ext → refused (Review Focus 1)
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values (B, PB || '11111111-0000-4000-8000-0000000000a4.pdf', 'x.pdf', 'pdf', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 1.9: A inserted a row for B (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values (A, PB || '11111111-0000-4000-8000-0000000000a4.pdf', 'x.pdf', 'pdf', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 1.10: A inserted a row with a path in B''s folder (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values (A, PA || '11111111-0000-4000-8000-0000000000a4.pdf', 'x.hwp', 'hwp', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 1.11: A inserted a row whose ext differs from the path (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes, created_at)
    values (A, PA || '11111111-0000-4000-8000-0000000000a4.pdf', 'x.pdf', 'pdf', 1, '2000-01-01');
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 1.12: A set created_at (→ %)', coalesce(st, 'success'); end if;

  -- table: constraints also apply to the student (exe, 20971521 bytes, 101-char memo)
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values (A, PA || '11111111-0000-4000-8000-0000000000a5.exe', 'x.exe', 'exe', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '23514' then raise exception 'FAIL 1.13: A inserted an exe row (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values (A, PA || '11111111-0000-4000-8000-0000000000a5.pdf', 'x.pdf', 'pdf', 20971521);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '23514' then raise exception 'FAIL 1.14: A inserted a 20971521-byte row (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes, memo)
    values (A, PA || '11111111-0000-4000-8000-0000000000a5.pdf', 'x.pdf', 'pdf', 1, repeat('a', 101));
  exception when others then st := sqlstate;
  end;
  if st is distinct from '23514' then raise exception 'FAIL 1.15: A inserted a 101-char memo (→ %)', coalesce(st, 'success'); end if;

  -- table: reads own rows only
  select count(*) into n from public.submissions;
  if n <> 1 then raise exception 'FAIL 1.16: A sees % rows, expected 1 (own)', n; end if;

  -- table: no update, no deleting B's row
  st := null;
  begin
    update public.submissions set memo = 'changed' where student_id = A;
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 1.17: A updated a row (→ %)', coalesce(st, 'success'); end if;
  delete from public.submissions where student_id = B;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 1.18: A deleted % of B''s rows', n; end if;

  -- 20 files per student: fill up to 20, the 21st row is refused with too_many (Review Focus 3)
  insert into public.submissions (student_id, path, file_name, ext, size_bytes)
  select A, PA || '22222222-0000-4000-8000-0000000000' || lpad(i::text, 2, '0') || '.png', 'p' || i || '.png', 'png', 1
  from generate_series(2, 20) i;
  select count(*) into n from public.submissions where student_id = A;
  if n <> 20 then raise exception 'FAIL 1.19: A has % rows, expected 20', n; end if;
  st := null; nm := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values (A, PA || '22222222-0000-4000-8000-000000000021.png', 'p21.png', 'png', 1);
  exception when others then st := sqlstate; nm := sqlerrm;
  end;
  if st is distinct from 'P0001' or nm is distinct from 'too_many' then
    raise exception 'FAIL 1.20: 21st row → % %, expected P0001 too_many', coalesce(st, 'success'), nm;
  end if;
  -- also when several rows arrive in one statement
  st := null;
  begin
    delete from public.submissions where path = PA || '22222222-0000-4000-8000-000000000020.png';
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values (A, PA || '22222222-0000-4000-8000-000000000030.png', 'a.png', 'png', 1),
           (A, PA || '22222222-0000-4000-8000-000000000031.png', 'b.png', 'png', 1);
  exception when others then st := sqlerrm;
  end;
  if st is distinct from 'too_many' then raise exception 'FAIL 1.21: two rows at 19 → %, expected too_many', coalesce(st, 'success'); end if;
  select count(*) into n from public.submissions where student_id = A;
  if n <> 20 then raise exception 'FAIL 1.22: A has % rows after the refused inserts, expected 20', n; end if;
end $$;

-- storage / table delete (own only). storage.protect_delete blocks raw SQL deletes unless
-- this flag is set; the Storage API sets it the same way.
select set_config('storage.allow_delete_query', 'true', true);
do $$
declare n int;
  PA constant text := 'f0000000-0000-4000-8000-00000000000a/';
begin
  delete from storage.objects where bucket_id = 'submissions' and name like 'f0000000-0000-4000-8000-00000000000b/%';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 1.23: A deleted % of B''s objects', n; end if;
  delete from storage.objects where bucket_id = 'submissions' and name = PA || '11111111-0000-4000-8000-0000000000a1.hwp';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL 1.24: A could not delete own object (% rows)', n; end if;
  delete from public.submissions where path = PA || '11111111-0000-4000-8000-0000000000a1.hwp';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL 1.25: A could not delete own row (% rows)', n; end if;
  -- a freed slot can be used again
  insert into public.submissions (student_id, path, file_name, ext, size_bytes)
  values ('f0000000-0000-4000-8000-00000000000a', PA || '22222222-0000-4000-8000-000000000040.py', 'robot.py', 'py', 1);
end $$;
reset role;

-- the 20-file limit is per student: B (1 file) can still submit while A is full
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-00000000000b","role":"authenticated","session_id":"f5555555-0000-4000-8000-00000000000b"}', true);
do $$
begin
  insert into storage.objects (bucket_id, name) values
    ('submissions', 'f0000000-0000-4000-8000-00000000000b/11111111-0000-4000-8000-0000000000b2.sb3');
  insert into public.submissions (student_id, path, file_name, ext, size_bytes)
  values ('f0000000-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-00000000000b/11111111-0000-4000-8000-0000000000b2.sb3', '게임.sb3', 'sb3', 1);
  if (select count(*) from public.submissions) <> 2 then raise exception 'FAIL 1.26: B does not see own 2 rows'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 2. student C (no consent date) → upload refused (Review Focus 2)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-00000000000c","role":"authenticated","session_id":"f5555555-0000-4000-8000-00000000000c"}', true);
do $$
declare st text;
begin
  if public.can_submit() then raise exception 'FAIL 2.1: can_submit() true without consent_on'; end if;
  st := null;
  begin
    insert into storage.objects (bucket_id, name) values
      ('submissions', 'f0000000-0000-4000-8000-00000000000c/11111111-0000-4000-8000-0000000000c9.pdf');
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 2.2: student without consent uploaded (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values ('f0000000-0000-4000-8000-00000000000c', 'f0000000-0000-4000-8000-00000000000c/11111111-0000-4000-8000-0000000000c9.pdf', 'x.pdf', 'pdf', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 2.3: student without consent inserted a row (→ %)', coalesce(st, 'success'); end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 3. student I (inactive) → nothing (Review Focus 2)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-00000000000d","role":"authenticated","session_id":"f5555555-0000-4000-8000-00000000000d"}', true);
select set_config('storage.allow_delete_query', 'true', true);
do $$
declare st text; n int;
  PI constant text := 'f0000000-0000-4000-8000-00000000000d/';
begin
  if public.can_submit() then raise exception 'FAIL 3.1: can_submit() true for an inactive student'; end if;
  st := null;
  begin
    insert into storage.objects (bucket_id, name) values ('submissions', PI || '11111111-0000-4000-8000-0000000000d2.pdf');
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 3.2: inactive student uploaded (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values ('f0000000-0000-4000-8000-00000000000d', PI || '11111111-0000-4000-8000-0000000000d2.pdf', 'x.pdf', 'pdf', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 3.3: inactive student inserted a row (→ %)', coalesce(st, 'success'); end if;
  select count(*) into n from storage.objects where bucket_id = 'submissions';
  if n <> 0 then raise exception 'FAIL 3.4: inactive student reads % objects', n; end if;
  select count(*) into n from public.submissions;
  if n <> 0 then raise exception 'FAIL 3.5: inactive student reads % rows', n; end if;
  delete from storage.objects where bucket_id = 'submissions';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 3.6: inactive student deleted % objects', n; end if;
  delete from public.submissions;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 3.7: inactive student deleted % rows', n; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 4. teacher: reads and deletes everything, uploads nothing
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-00000000000f","role":"authenticated","session_id":"f5555555-0000-4000-8000-00000000000f"}', true);
select set_config('storage.allow_delete_query', 'true', true);
do $$
declare st text; n int;
  PB constant text := 'f0000000-0000-4000-8000-00000000000b/';
begin
  if not public.is_teacher() then raise exception 'FAIL 4.0: is_teacher() false'; end if;
  if public.can_submit() then raise exception 'FAIL 4.1: can_submit() true for the teacher'; end if;
  select count(*) into n from public.submissions
   where student_id in ('f0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-00000000000d');
  if n <> 23 then raise exception 'FAIL 4.2: teacher sees % rows, expected 23 (A 20, B 2, I 1)', n; end if;
  select count(*) into n from storage.objects
   where bucket_id = 'submissions' and name similar to '(f0000000-0000-4000-8000-00000000000b|f0000000-0000-4000-8000-00000000000d)/%';
  if n <> 3 then raise exception 'FAIL 4.3: teacher sees % objects of B and I, expected 3', n; end if;

  st := null;
  begin
    insert into storage.objects (bucket_id, name) values ('submissions', PB || '11111111-0000-4000-8000-0000000000f1.pdf');
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 4.4: teacher uploaded into B''s folder (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into storage.objects (bucket_id, name) values
      ('submissions', 'f0000000-0000-4000-8000-00000000000f/11111111-0000-4000-8000-0000000000f1.pdf');
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 4.5: teacher uploaded into own folder (→ %)', coalesce(st, 'success'); end if;
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values ('f0000000-0000-4000-8000-00000000000b', PB || '11111111-0000-4000-8000-0000000000f1.pdf', 'x.pdf', 'pdf', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 4.6: teacher inserted a row (→ %)', coalesce(st, 'success'); end if;

  st := null;
  begin
    update public.submissions set memo = 'x' where student_id = 'f0000000-0000-4000-8000-00000000000b';
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 4.7: teacher updated a row (→ %)', coalesce(st, 'success'); end if;
  update storage.objects set metadata = '{"x":1}' where bucket_id = 'submissions';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 4.8: teacher updated % objects', n; end if;

  delete from storage.objects where bucket_id = 'submissions' and name = PB || '11111111-0000-4000-8000-0000000000b1.pdf';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL 4.9: teacher could not delete B''s object (% rows)', n; end if;
  delete from public.submissions where path = PB || '11111111-0000-4000-8000-0000000000b1.pdf';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL 4.10: teacher could not delete B''s row (% rows)', n; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 4b. object cap: at most 21 objects per folder
-- (21 so the page's 21st upload still reaches 'too_many' on the table insert). B has 1 object
-- (b2.sb3) and 1 row; one upload per statement, as the Storage API does.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-00000000000b","role":"authenticated","session_id":"f5555555-0000-4000-8000-00000000000b"}', true);
select set_config('storage.allow_delete_query', 'true', true);
do $$
declare n int; st text;
  PB constant text := 'f0000000-0000-4000-8000-00000000000b/';
begin
  n := public.submission_object_count();
  if n <> 1 then raise exception 'FAIL 4b.1: submission_object_count() = % for B, expected 1', n; end if;
  for i in 2..21 loop
    insert into storage.objects (bucket_id, name)
    values ('submissions', PB || '44444444-0000-4000-8000-0000000000' || lpad(i::text, 2, '0') || '.png');
  end loop;
  n := public.submission_object_count();
  if n <> 21 then raise exception 'FAIL 4b.2: B has % objects, expected 21 (21st allowed)', n; end if;
  st := null;
  begin
    insert into storage.objects (bucket_id, name) values ('submissions', PB || '44444444-0000-4000-8000-000000000022.png');
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 4b.3: 22nd object uploaded (→ %)', coalesce(st, 'success'); end if;
  -- deleting one frees a slot
  delete from storage.objects where bucket_id = 'submissions' and name = PB || '44444444-0000-4000-8000-000000000021.png';
  insert into storage.objects (bucket_id, name) values ('submissions', PB || '44444444-0000-4000-8000-000000000022.png');
end $$;
reset role;
-- the cap counts only the caller's own folder (I's object and others do not count for A/B)
do $$
begin
  if (select count(*) from storage.objects where bucket_id = 'submissions' and name like 'f0000000-0000-4000-8000-00000000000b/%') <> 21 then
    raise exception 'FAIL 4b.4: B does not have exactly 21 objects';
  end if;
end $$;

-- ---------------------------------------------------------------- 5. revoked session (PIN reset) → refused (Review Focus 2)
select public.revoke_sessions('f0000000-0000-4000-8000-00000000000a');
insert into storage.objects (bucket_id, name) values
  ('submissions', 'f0000000-0000-4000-8000-00000000000a/22222222-0000-4000-8000-000000000040.py');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-00000000000a","role":"authenticated","session_id":"f5555555-0000-4000-8000-00000000000a"}', true);
select set_config('storage.allow_delete_query', 'true', true);
do $$
declare st text; n int;
  PA constant text := 'f0000000-0000-4000-8000-00000000000a/';
begin
  if public.can_submit() then raise exception 'FAIL 5.1: can_submit() true after the session was revoked'; end if;
  st := null;
  begin
    insert into storage.objects (bucket_id, name) values ('submissions', PA || '11111111-0000-4000-8000-0000000000a9.pdf');
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 5.2: revoked session uploaded (→ %)', coalesce(st, 'success'); end if;
  -- A is at 20 files: the refusal must be the policy's (42501), not the 20-file trigger's
  st := null;
  begin
    insert into public.submissions (student_id, path, file_name, ext, size_bytes)
    values ('f0000000-0000-4000-8000-00000000000a', PA || '11111111-0000-4000-8000-0000000000a9.pdf', 'x.pdf', 'pdf', 1);
  exception when others then st := sqlstate;
  end;
  if st is distinct from '42501' then raise exception 'FAIL 5.3: revoked session inserted a row (→ %)', coalesce(st, 'success'); end if;
  select count(*) into n from storage.objects where bucket_id = 'submissions';
  if n <> 0 then raise exception 'FAIL 5.4: revoked session reads % objects', n; end if;
  select count(*) into n from public.submissions;
  if n <> 0 then raise exception 'FAIL 5.5: revoked session reads % rows', n; end if;
  delete from storage.objects where bucket_id = 'submissions';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 5.6: revoked session deleted % objects', n; end if;
  delete from public.submissions;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 5.7: revoked session deleted % rows', n; end if;
  -- a token without session_id is refused the same way
  perform set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
  if public.can_submit() then raise exception 'FAIL 5.8: can_submit() true without session_id'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 6. anon: nothing
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
declare n int;
begin
  begin
    perform public.can_submit();
    raise exception 'FAIL 6.1: anon could run can_submit()';
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.submissions;
    if n <> 0 then raise exception 'FAIL 6.2: anon sees % rows', n; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from storage.objects where bucket_id = 'submissions';
    if n <> 0 then raise exception 'FAIL 6.3: anon sees % objects', n; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values
      ('submissions', 'f0000000-0000-4000-8000-00000000000b/11111111-0000-4000-8000-0000000000e1.pdf');
    raise exception 'FAIL 6.4: anon uploaded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------- 7. deleting a student removes the rows (Review Focus 5, table part)
do $$
begin
  delete from auth.users where id = 'f0000000-0000-4000-8000-00000000000a';
  if exists (select 1 from public.submissions where path like 'f0000000-0000-4000-8000-00000000000a/%') then
    raise exception 'FAIL 7.1: A''s submissions rows left after deleting A';
  end if;
  if (select count(*) from public.submissions where student_id = 'f0000000-0000-4000-8000-00000000000b') <> 1 then
    raise exception 'FAIL 7.2: deleting A touched B''s rows';
  end if;
end $$;

select 'ALL SUBMISSIONS CHECKS PASSED' as result;
do $$ begin raise notice 'ALL SUBMISSIONS CHECKS PASSED'; end $$;

rollback;
