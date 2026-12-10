-- RLS / access-rule check for robomakers-ai (Task 1).
-- Runs as one transaction and ends in ROLLBACK: every row it creates
-- (auth.users, students, inventions, messages, storage.objects …) is thrown away.
-- Any failed expectation aborts with 'FAIL <n>: …'. Success = 'ALL RLS CHECKS PASSED'.
-- Needs migrations 0001 + 0002 + 0003. Local run (throwaway Postgres, see local_mock.sql):
--   psql -v ON_ERROR_STOP=1 -f local_mock.sql -f ../migrations/0001_schema.sql \
--        -f ../migrations/0002_hardening.sql -f ../migrations/0003_purge.sql -f rls_check.sql
-- Every signed-in user gets an auth.sessions row and a session_id claim, like a real token;
-- section 11 revokes A's session (PIN reset) and checks the still-valid token is refused.
--
-- Fixed ids (only live inside this transaction):
--   A  = student A          aaaaaaaa-0000-4000-8000-00000000000a
--   B  = student B          aaaaaaaa-0000-4000-8000-00000000000b
--   T  = teacher            aaaaaaaa-0000-4000-8000-00000000000c
--   D  = auth user, no students row  aaaaaaaa-0000-4000-8000-00000000000d
--   IA = A's invention      bbbbbbbb-0000-4000-8000-00000000000a
--   IB = B's invention      bbbbbbbb-0000-4000-8000-00000000000b
--   CL = class              cccccccc-0000-4000-8000-000000000001

begin;

-- ---------------------------------------------------------------- setup (postgres)
insert into auth.users (instance_id, id, aud, role, email) values
  ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-4000-8000-00000000000a', 'authenticated', 'authenticated', 'rls-a@rls-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-4000-8000-00000000000b', 'authenticated', 'authenticated', 'rls-b@rls-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-4000-8000-00000000000c', 'authenticated', 'authenticated', 'rls-t@rls-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-4000-8000-00000000000d', 'authenticated', 'authenticated', 'rls-d@rls-test.invalid');

-- baseline of this month's real cost, so the check below works on a non-empty database
create temp table _rls_base on commit drop as select public.cost_this_month() as cost;

insert into public.classes (id, name, project_end_date)
values ('cccccccc-0000-4000-8000-000000000001', 'RLS 테스트반', current_date + 30);

insert into public.students (id, code, nickname, class_id, grade_group, role) values
  ('aaaaaaaa-0000-4000-8000-00000000000a', 'RLS-A', '에이', 'cccccccc-0000-4000-8000-000000000001', 'elem', 'student'),
  ('aaaaaaaa-0000-4000-8000-00000000000b', 'RLS-B', '비', null, 'middle', 'student');

-- sessions (ids 5555…-<user>) matching the session_id claim of each token below
insert into auth.sessions (id, user_id) values
  ('55555555-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000a'),
  ('55555555-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000b'),
  ('55555555-0000-4000-8000-00000000000c', 'aaaaaaaa-0000-4000-8000-00000000000c'),
  ('55555555-0000-4000-8000-00000000000d', 'aaaaaaaa-0000-4000-8000-00000000000d');

-- the live project already has the real teacher (code TEACHER): move it aside inside this
-- transaction so promote_teacher can give the test teacher that code (rolled back at the end)
update public.students set code = 'TEACHER-' || left(id::text, 8) where code = 'TEACHER';

-- teacher via promote_teacher (as the dashboard SQL editor would run it)
select public.promote_teacher('RLS-T@rls-test.invalid');

insert into public.inventions (id, student_id, title, data, ai, updated_at) values
  ('bbbbbbbb-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000a', 'A 작품', '{"motive":"a"}', '{"motive":"prev"}', '2026-01-01T00:00:00Z'),
  ('bbbbbbbb-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000b', 'B 작품', '{"motive":"b"}', '{}', '2026-01-01T00:00:00Z');

-- usage_today / cost_this_month fixtures (KST day and month boundaries; Review Focus 3)
insert into public.messages (student_id, feature, role, content, blocked, cost_usd, created_at)
select 'aaaaaaaa-0000-4000-8000-00000000000a', f, r, 'x', b, 0, ts
from (values
  -- counted: today KST 00:30
  ('invent', 'user',      false, (date_trunc('day', now() at time zone 'Asia/Seoul') + interval '30 minutes') at time zone 'Asia/Seoul'),
  -- not counted: yesterday KST 23:59 (= today UTC on the server)
  ('invent', 'user',      false, (date_trunc('day', now() at time zone 'Asia/Seoul') - interval '1 minute') at time zone 'Asia/Seoul'),
  -- not counted: blocked
  ('invent', 'user',      true,  now()),
  -- not counted: assistant reply / internal
  ('invent', 'assistant', false, now()),
  ('invent', 'internal',  false, now()),
  -- other feature
  ('robot_chat', 'user',  false, now())
) as v(f, r, b, ts);

insert into public.messages (student_id, feature, role, content, cost_usd, created_at) values
  -- previous KST month (1 µs before the month starts): must NOT count
  ('aaaaaaaa-0000-4000-8000-00000000000b', 'summary', 'internal', 'ok', 100,
     (date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') - interval '1 microsecond'),
  -- first instant of this KST month: counts
  ('aaaaaaaa-0000-4000-8000-00000000000b', 'moderation', 'internal', 'ok', 1.5,
     date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'),
  ('aaaaaaaa-0000-4000-8000-00000000000b', 'robot_chat', 'user', 'B 질문', 0, now());

insert into public.flags (student_id, message_id, direction, reason)
select student_id, id, 'input', 'rls test' from public.messages
where student_id = 'aaaaaaaa-0000-4000-8000-00000000000b' and feature = 'robot_chat';

insert into public.conversations (id, student_id, title) values
  ('dddddddd-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-00000000000a', 'A 대화'),
  ('dddddddd-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-00000000000b', 'B 대화');

insert into public.cost_archive (month, cost_usd) values ('2000-01', 1);

insert into storage.objects (bucket_id, name) values
  ('figures', 'aaaaaaaa-0000-4000-8000-00000000000a/bbbbbbbb-0000-4000-8000-00000000000a/sImg.jpg'),
  ('figures', 'aaaaaaaa-0000-4000-8000-00000000000b/bbbbbbbb-0000-4000-8000-00000000000b/img.jpg');

-- ---------------------------------------------------------------- checks as postgres
do $$
declare v jsonb; n int;
begin
  -- settings default = DEFAULT_SETTINGS in supabase/functions/_shared/types.ts
  select value into v from public.settings where id = 1;
  if v is distinct from '{"models":{"haiku":"claude-haiku-5-5","sonnet":"claude-sonnet-5-5"},"daily_limits":{"invent":30,"robot_chat":60,"robot_code":15},"hours":{"start":7,"end":23},"monthly_budget_usd":40,"max_input_chars":12000,"budget_alert_sent_month":null}'::jsonb then
    raise exception 'FAIL 0.1: settings default differs: %', v;
  end if;
  select count(*) into n from public.students
   where id = 'aaaaaaaa-0000-4000-8000-00000000000c' and role = 'teacher' and code = 'TEACHER' and active;
  if n <> 1 then raise exception 'FAIL 0.2: promote_teacher did not create the teacher row'; end if;
  if (select count(*) from storage.buckets where id = 'figures' and not public) <> 1 then
    raise exception 'FAIL 0.3: private bucket figures missing';
  end if;
  -- usage_today: KST day boundary, role=user, blocked=false, feature filter
  n := public.usage_today('aaaaaaaa-0000-4000-8000-00000000000a', 'invent');
  if n <> 1 then raise exception 'FAIL 0.4: usage_today(A, invent) = %, expected 1', n; end if;
  n := public.usage_today('aaaaaaaa-0000-4000-8000-00000000000a', 'robot_chat');
  if n <> 1 then raise exception 'FAIL 0.5: usage_today(A, robot_chat) = %, expected 1', n; end if;
  -- cost_this_month: KST month boundary
  if public.cost_this_month() <> (select cost from _rls_base) + 1.5 then
    raise exception 'FAIL 0.6: cost_this_month = %, expected base + 1.5', public.cost_this_month();
  end if;
  -- server (service role) writes ai without touching updated_at
  update public.inventions set ai = ai || '{"goal":"server"}' where id = 'bbbbbbbb-0000-4000-8000-00000000000a';
  if (select updated_at from public.inventions where id = 'bbbbbbbb-0000-4000-8000-00000000000a') <> '2026-01-01T00:00:00Z' then
    raise exception 'FAIL 0.7: writing ai changed updated_at';
  end if;
end $$;

-- future objects in public start locked (0002 default privileges); probes are rolled back
create table public._rls_probe (x int);
create function public._rls_probe_fn() returns int language sql as 'select 1';
do $$
begin
  if has_table_privilege('anon', 'public._rls_probe', 'select')
     or has_table_privilege('authenticated', 'public._rls_probe', 'select')
     or has_table_privilege('authenticated', 'public._rls_probe', 'insert') then
    raise exception 'FAIL 0.8: a new public table is open to anon/authenticated by default';
  end if;
  if has_function_privilege('anon', 'public._rls_probe_fn()', 'execute') then
    raise exception 'FAIL 0.9: a new public function is executable by anon by default';
  end if;
end $$;
drop function public._rls_probe_fn();
drop table public._rls_probe;

-- ---------------------------------------------------------------- student A
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-00000000000a","role":"authenticated","session_id":"55555555-0000-4000-8000-00000000000a"}', true);

do $$
declare
  n int; ok boolean; err text; ts1 timestamptz; ts2 timestamptz; d jsonb; aj jsonb;
  A constant uuid := 'aaaaaaaa-0000-4000-8000-00000000000a';
  B constant uuid := 'aaaaaaaa-0000-4000-8000-00000000000b';
  IA constant uuid := 'bbbbbbbb-0000-4000-8000-00000000000a';
  IB constant uuid := 'bbbbbbbb-0000-4000-8000-00000000000b';
begin
  if auth.uid() is distinct from A then raise exception 'FAIL 1.0: jwt sub not applied'; end if;

  -- reads: own rows only
  select count(*) into n from public.inventions where student_id = B;
  if n <> 0 then raise exception 'FAIL 1.1: A sees % of B''s inventions', n; end if;
  select count(*) into n from public.inventions where student_id = A;
  if n <> 1 then raise exception 'FAIL 1.2: A sees % own inventions, expected 1', n; end if;
  select count(*) into n from public.students;
  if n <> 1 then raise exception 'FAIL 1.3: A sees % students rows, expected 1 (own)', n; end if;
  select count(*) into n from public.students where id = A and nickname = '에이' and grade_group = 'elem' and role = 'student' and active;
  if n <> 1 then raise exception 'FAIL 1.4: A cannot read own students columns'; end if;
  select count(*) into n from public.messages where student_id = B;
  if n <> 0 then raise exception 'FAIL 1.5: A sees % of B''s messages', n; end if;
  select count(*) into n from public.messages where student_id = A;
  if n < 1 then raise exception 'FAIL 1.6: A cannot read own messages'; end if;
  select count(*) into n from public.conversations;
  if n <> 1 then raise exception 'FAIL 1.7: A sees % conversations, expected 1', n; end if;
  select count(*) into n from public.classes;
  if n <> 1 then raise exception 'FAIL 1.8: A sees % classes, expected own class only', n; end if;
  if public.is_teacher() then raise exception 'FAIL 1.9: is_teacher() true for student'; end if;

  -- reads of teacher/service-only tables: no rows or no privilege
  foreach err in array array['flags', 'settings', 'cost_archive'] loop
    begin
      execute format('select count(*) from public.%I', err) into n;
      if n <> 0 then raise exception 'FAIL 1.10: A reads % rows of %', n, err; end if;
    exception when insufficient_privilege then null;
    end;
  end loop;

  -- writes that must be refused
  ok := false;
  begin
    insert into public.messages (student_id, feature, role, content) values (A, 'invent', 'user', 'x');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 2.1: A could insert into messages'; end if;

  ok := false;
  begin
    insert into public.flags (student_id, direction, reason) values (A, 'input', 'x');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 2.2: A could insert into flags'; end if;

  ok := false;
  begin
    update public.settings set value = '{}' where id = 1;
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 2.3: A could update settings'; end if;

  ok := false;
  begin
    insert into public.cost_archive (month, cost_usd) values ('2001-01', 0);
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 2.4: A could insert into cost_archive'; end if;

  ok := false;
  begin
    insert into public.classes (name) values ('x');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 2.5: A could insert into classes'; end if;

  ok := false;
  begin
    insert into public.conversations (student_id, title) values (A, 'x');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 2.6: A could insert into conversations'; end if;

  ok := false;
  begin
    insert into public.inventions (student_id, title) values (A, 'x');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 2.7: A could insert into inventions directly'; end if;

  -- students: A cannot change own active / role / limits (0 rows or privilege error)
  begin
    update public.students set active = true where id = A;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL 2.8: A updated own students.active (% rows)', n; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.students set role = 'teacher', daily_limits = '{"invent":999}' where id = A;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL 2.9: A updated own role/limits (% rows)', n; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.inventions set title = 'hack', updated_at = now() where id = IA;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL 2.10: A updated inventions directly (% rows)', n; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.inventions where id = IA;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL 2.11: A deleted inventions directly (% rows)', n; end if;
  exception when insufficient_privilege then null;
  end;

  -- save_invention: stale p_expected → conflict (Review Focus 1)
  err := null;
  begin
    perform public.save_invention(IA, '{"motive":"old device"}', 't', '2025-12-31T00:00:00Z');
  exception when others then err := sqlerrm;
  end;
  if err is distinct from 'conflict' then raise exception 'FAIL 3.1: stale save → %, expected conflict', coalesce(err, 'success'); end if;

  -- p_expected null on an existing id → conflict
  err := null;
  begin
    perform public.save_invention(IA, '{"motive":"x"}', 't', null);
  exception when others then err := sqlerrm;
  end;
  if err is distinct from 'conflict' then raise exception 'FAIL 3.2: insert on existing id → %, expected conflict', coalesce(err, 'success'); end if;

  -- B's invention with B's exact updated_at → conflict (not owner)
  err := null;
  begin
    perform public.save_invention(IB, '{"motive":"hijack"}', 't', '2026-01-01T00:00:00Z');
  exception when others then err := sqlerrm;
  end;
  if err is distinct from 'conflict' then raise exception 'FAIL 3.3: save on B''s invention → %, expected conflict', coalesce(err, 'success'); end if;
  err := null;
  begin
    perform public.save_invention(IB, '{"motive":"hijack"}', 't', null);
  exception when others then err := sqlerrm;
  end;
  if err is distinct from 'conflict' then raise exception 'FAIL 3.4: insert on B''s id → %, expected conflict', coalesce(err, 'success'); end if;

  -- correct p_expected → saved; name/school/teacher stripped; ai untouched
  ts1 := public.save_invention(IA, '{"motive":"new","name":"홍길동","school":"OO초","teacher":"김선생"}', '새 제목', '2026-01-01T00:00:00Z');
  select data, ai into d, aj from public.inventions where id = IA and updated_at = ts1 and title = '새 제목';
  if d is null then raise exception 'FAIL 3.5: saved row not visible with returned updated_at'; end if;
  if d ?| array['name', 'school', 'teacher'] then raise exception 'FAIL 3.6: private keys stored: %', d; end if;
  if d->>'motive' <> 'new' then raise exception 'FAIL 3.7: data not saved: %', d; end if;
  if aj <> '{"motive":"prev","goal":"server"}'::jsonb then raise exception 'FAIL 3.8: save changed ai: %', aj; end if;

  -- the other device still holds the old timestamp → conflict; chained save with new ts → ok and later
  err := null;
  begin
    perform public.save_invention(IA, '{"motive":"other device"}', 't', '2026-01-01T00:00:00Z');
  exception when others then err := sqlerrm;
  end;
  if err is distinct from 'conflict' then raise exception 'FAIL 3.9: second device save → %, expected conflict', coalesce(err, 'success'); end if;
  ts2 := public.save_invention(IA, '{"motive":"newer"}', '새 제목', ts1);
  if not ts2 > ts1 then raise exception 'FAIL 3.10: updated_at did not advance (% → %)', ts1, ts2; end if;

  -- new invention (p_expected null) → inserted for A
  ts1 := public.save_invention('bbbbbbbb-0000-4000-8000-0000000000aa', '{"motive":"first"}', '두 번째', null);
  select count(*) into n from public.inventions
   where id = 'bbbbbbbb-0000-4000-8000-0000000000aa' and student_id = A and updated_at = ts1 and ai = '{}'::jsonb;
  if n <> 1 then raise exception 'FAIL 3.11: new invention not inserted for A'; end if;

  -- title is capped at 200 characters
  perform public.save_invention('bbbbbbbb-0000-4000-8000-0000000000aa', '{}', repeat('가', 300), ts1);
  select char_length(title) into n from public.inventions where id = 'bbbbbbbb-0000-4000-8000-0000000000aa';
  if n <> 200 then raise exception 'FAIL 3.12: title length %, expected 200', n; end if;

  -- storage: own folder only
  select count(*) into n from storage.objects where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000b/%';
  if n <> 0 then raise exception 'FAIL 4.1: A sees % of B''s figures objects', n; end if;
  select count(*) into n from storage.objects where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000a/%';
  if n <> 1 then raise exception 'FAIL 4.2: A sees % own figures objects, expected 1', n; end if;
  ok := false;
  begin
    insert into storage.objects (bucket_id, name) values ('figures', 'aaaaaaaa-0000-4000-8000-00000000000b/x/img.jpg');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 4.3: A could upload into B''s folder'; end if;
  insert into storage.objects (bucket_id, name) values ('figures', 'aaaaaaaa-0000-4000-8000-00000000000a/bbbbbbbb-0000-4000-8000-00000000000a/img.jpg');
  update storage.objects set metadata = '{"upsert":true}'
   where bucket_id = 'figures' and name = 'aaaaaaaa-0000-4000-8000-00000000000a/bbbbbbbb-0000-4000-8000-00000000000a/img.jpg';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL 4.4: A cannot update (upsert) own object'; end if;
  ok := false;
  begin
    update storage.objects set name = 'aaaaaaaa-0000-4000-8000-00000000000b/stolen.jpg'
     where bucket_id = 'figures' and name = 'aaaaaaaa-0000-4000-8000-00000000000a/bbbbbbbb-0000-4000-8000-00000000000a/img.jpg';
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 4.5: A could move own object into B''s folder'; end if;
  update storage.objects set metadata = '{}' where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000b/%';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 4.6: A updated B''s object'; end if;

  -- usage / cost functions: own usage ok, others' usage and academy cost refused
  n := public.usage_today(A, 'invent');
  if n <> 1 then raise exception 'FAIL 5.1: usage_today(A) as A = %, expected 1', n; end if;
  ok := false;
  begin
    perform public.usage_today(B, 'robot_chat');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 5.2: A could read B''s usage'; end if;
  ok := false;
  begin
    perform public.cost_this_month();
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 5.3: A could read cost_this_month'; end if;
  ok := false;
  begin
    perform public.promote_teacher('rls-a@rls-test.invalid');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 5.4: A could call promote_teacher'; end if;
end $$;

-- storage delete (own only). The storage.protect_delete trigger blocks raw SQL deletes
-- unless this flag is set; the Storage API sets it the same way.
select set_config('storage.allow_delete_query', 'true', true);
do $$
declare n int;
begin
  delete from storage.objects where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000b/%';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 4.7: A deleted B''s object'; end if;
  delete from storage.objects where bucket_id = 'figures' and name = 'aaaaaaaa-0000-4000-8000-00000000000a/bbbbbbbb-0000-4000-8000-00000000000a/img.jpg';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL 4.8: A could not delete own object (% rows)', n; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- auth user without a students row
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-00000000000d","role":"authenticated","session_id":"55555555-0000-4000-8000-00000000000d"}', true);
do $$
declare err text;
begin
  begin
    perform public.save_invention('bbbbbbbb-0000-4000-8000-0000000000dd', '{}', 'x', null);
  exception when others then err := sqlerrm;
  end;
  if err is distinct from 'not_active' then raise exception 'FAIL 6.1: user without students row saved (→ %)', coalesce(err, 'success'); end if;
  if (select count(*) from public.students) <> 0 then raise exception 'FAIL 6.2: non-student sees students rows'; end if;
  -- an auth user without a students row cannot upload, even into its own folder
  begin
    insert into storage.objects (bucket_id, name) values ('figures', 'aaaaaaaa-0000-4000-8000-00000000000d/x/img.jpg');
    raise exception 'FAIL 6.3: user without students row uploaded a figure';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------- teacher
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-00000000000c","role":"authenticated","session_id":"55555555-0000-4000-8000-00000000000c"}', true);

do $$
declare
  n int; ok boolean;
  A constant uuid := 'aaaaaaaa-0000-4000-8000-00000000000a';
  B constant uuid := 'aaaaaaaa-0000-4000-8000-00000000000b';
begin
  if not public.is_teacher() then raise exception 'FAIL 7.1: is_teacher() false for teacher'; end if;
  select count(*) into n from public.inventions where student_id = B;
  if n <> 1 then raise exception 'FAIL 7.2: teacher sees % of B''s inventions, expected 1', n; end if;
  select count(*) into n from public.students where id in (A, B, 'aaaaaaaa-0000-4000-8000-00000000000c');
  if n <> 3 then raise exception 'FAIL 7.3: teacher sees % students, expected 3', n; end if;
  select count(*) into n from public.messages where student_id = B;
  if n < 1 then raise exception 'FAIL 7.4: teacher cannot read B''s messages'; end if;
  select count(*) into n from public.flags where student_id = B;
  if n <> 1 then raise exception 'FAIL 7.5: teacher cannot read flags'; end if;
  select count(*) into n from public.conversations;
  if n < 2 then raise exception 'FAIL 7.6: teacher cannot read all conversations'; end if;
  select count(*) into n from public.settings;
  if n <> 1 then raise exception 'FAIL 7.7: teacher cannot read settings'; end if;
  select count(*) into n from public.cost_archive where month = '2000-01';
  if n <> 1 then raise exception 'FAIL 7.8: teacher cannot read cost_archive'; end if;
  select count(*) into n from public.classes where id = 'cccccccc-0000-4000-8000-000000000001';
  if n <> 1 then raise exception 'FAIL 7.9: teacher cannot read classes'; end if;
  select count(*) into n from storage.objects where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000b/%';
  if n <> 1 then raise exception 'FAIL 7.10: teacher cannot read B''s figures object'; end if;
  n := public.usage_today(A, 'invent');
  if n <> 1 then raise exception 'FAIL 7.11: teacher usage_today(A) = %, expected 1', n; end if;
  perform public.cost_this_month();

  -- teacher is read-only too (writes go through the service role)
  ok := false;
  begin
    insert into public.messages (student_id, feature, role, content) values (B, 'invent', 'user', 'x');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 7.12: teacher could insert into messages'; end if;
  begin
    update public.students set active = false where id = B;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL 7.13: teacher updated students directly'; end if;
  exception when insufficient_privilege then null;
  end;
  ok := false;
  begin
    insert into storage.objects (bucket_id, name) values ('figures', 'aaaaaaaa-0000-4000-8000-00000000000b/t/img.jpg');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 7.14: teacher could write into B''s folder'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- inactive student
update public.students set active = false where id = 'aaaaaaaa-0000-4000-8000-00000000000b';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-00000000000b","role":"authenticated","session_id":"55555555-0000-4000-8000-00000000000b"}', true);
do $$
declare err text;
begin
  begin
    perform public.save_invention('bbbbbbbb-0000-4000-8000-00000000000b', '{}', 'x', '2026-01-01T00:00:00Z');
  exception when others then err := sqlerrm;
  end;
  if err is distinct from 'not_active' then raise exception 'FAIL 8.1: inactive student saved (→ %)', coalesce(err, 'success'); end if;
end $$;
-- inactive student: no access to own figures (read, upload, overwrite, delete); Review Focus 5
do $$
declare n int; ok boolean;
begin
  if public.is_active_student() then raise exception 'FAIL 8.2: is_active_student() true for inactive student'; end if;
  select count(*) into n from storage.objects where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000b/%';
  if n <> 0 then raise exception 'FAIL 8.3: inactive student reads % own figures', n; end if;
  ok := false;
  begin
    insert into storage.objects (bucket_id, name) values ('figures', 'aaaaaaaa-0000-4000-8000-00000000000b/bbbbbbbb-0000-4000-8000-00000000000b/sImg.jpg');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 8.4: inactive student uploaded a figure'; end if;
  update storage.objects set metadata = '{"overwrite":true}' where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000b/%';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 8.5: inactive student overwrote % own figures', n; end if;
  delete from storage.objects where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000b/%';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 8.6: inactive student deleted % own figures', n; end if;
end $$;
reset role;
do $$
begin
  if (select count(*) from storage.objects where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000b/%') <> 1 then
    raise exception 'FAIL 8.7: B''s figure changed while B was inactive';
  end if;
end $$;

-- ---------------------------------------------------------------- revoked session (PIN reset); Review Focus 5
-- A is active, but the teacher reset A's PIN: revoke_sessions deleted A's session, while A's
-- access token is still a validly signed JWT until it expires.
select public.revoke_sessions('aaaaaaaa-0000-4000-8000-00000000000a');
insert into storage.objects (bucket_id, name) values
  ('figures', 'aaaaaaaa-0000-4000-8000-00000000000a/bbbbbbbb-0000-4000-8000-00000000000a/keep.jpg');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-00000000000a","role":"authenticated","session_id":"55555555-0000-4000-8000-00000000000a"}', true);
do $$
declare err text; n int; ok boolean;
begin
  if public.is_active_student() then raise exception 'FAIL 11.1: is_active_student() true after the session was revoked'; end if;
  begin
    perform public.save_invention('bbbbbbbb-0000-4000-8000-0000000000a1', '{}', 'x', null);
  exception when others then err := sqlerrm;
  end;
  if err is distinct from 'not_active' then raise exception 'FAIL 11.2: revoked session saved (→ %)', coalesce(err, 'success'); end if;
  ok := false;
  begin
    insert into storage.objects (bucket_id, name) values ('figures', 'aaaaaaaa-0000-4000-8000-00000000000a/bbbbbbbb-0000-4000-8000-00000000000a/new.jpg');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'FAIL 11.3: revoked session uploaded a figure'; end if;
  select count(*) into n from storage.objects where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000a/%';
  if n <> 0 then raise exception 'FAIL 11.4: revoked session reads % own figures', n; end if;
  update storage.objects set metadata = '{"x":1}' where bucket_id = 'figures' and name like 'aaaaaaaa-0000-4000-8000-00000000000a/%';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 11.5: revoked session overwrote % own figures', n; end if;
end $$;
-- a token without session_id (or with an unknown one) is refused the same way
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-00000000000a","role":"authenticated"}', true);
do $$
begin
  if public.is_active_student() then raise exception 'FAIL 11.6: is_active_student() true without session_id'; end if;
end $$;
reset role;
-- a new login creates a new session → allowed again
insert into auth.sessions (id, user_id) values ('55555555-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-00000000000a');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-00000000000a","role":"authenticated","session_id":"55555555-0000-4000-8000-0000000000a2"}', true);
do $$
begin
  if not public.is_active_student() then raise exception 'FAIL 11.7: new session not accepted'; end if;
  perform public.save_invention('bbbbbbbb-0000-4000-8000-0000000000a2', '{}', 'x', null);
  -- another user's session id in A's token does not count
  perform set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-00000000000a","role":"authenticated","session_id":"55555555-0000-4000-8000-00000000000c"}', true);
  if public.is_active_student() then raise exception 'FAIL 11.8: another user''s session accepted'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- anon: nothing anywhere
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
declare t record; n int; fn text;
begin
  for t in
    select schemaname, tablename from pg_tables where schemaname = 'public'
    union all select 'storage', 'objects'
    union all select 'storage', 'buckets'
  loop
    begin
      execute format('select count(*) from %I.%I', t.schemaname, t.tablename) into n;
      if n <> 0 then raise exception 'FAIL 9.1: anon sees % rows in %.%', n, t.schemaname, t.tablename; end if;
    exception when insufficient_privilege then null;
    end;
  end loop;
  foreach fn in array array[
    'select public.save_invention(gen_random_uuid(), ''{}'', ''x'', null)',
    'select public.usage_today(''aaaaaaaa-0000-4000-8000-00000000000a'', ''invent'')',
    'select public.cost_this_month()',
    'select public.promote_teacher(''rls-a@rls-test.invalid'')',
    'select public.is_teacher()',
    'select public.is_active_student()'
  ] loop
    begin
      execute fn;
      raise exception 'FAIL 9.2: anon could run: %', fn;
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;
reset role;

-- ---------------------------------------------------------------- deleting a student keeps cost rows
do $$
declare before numeric; n int;
begin
  before := public.cost_this_month();
  delete from auth.users where id = 'aaaaaaaa-0000-4000-8000-00000000000b';
  if exists (select 1 from public.students where id = 'aaaaaaaa-0000-4000-8000-00000000000b') then
    raise exception 'FAIL 10.1: students row not removed with the auth user';
  end if;
  if public.cost_this_month() <> before then
    raise exception 'FAIL 10.2: deleting a student changed cost_this_month (% → %)', before, public.cost_this_month();
  end if;
  select count(*) into n from public.messages where student_id is null and content = 'B 질문';
  if n <> 1 then raise exception 'FAIL 10.3: B''s messages were not kept with student_id null'; end if;
  select count(*) into n from public.flags where student_id is null and reason = 'rls test';
  if n <> 1 then raise exception 'FAIL 10.4: B''s flags were not kept with student_id null'; end if;
end $$;

select 'ALL RLS CHECKS PASSED' as result;
do $$ begin raise notice 'ALL RLS CHECKS PASSED'; end $$;
rollback;
