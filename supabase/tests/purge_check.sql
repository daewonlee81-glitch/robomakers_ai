-- Retention purge check for robomakers-ai (Task 6, migration 0003_purge): purge_expired,
-- revoke_sessions, set_budget_alert_month, auth_user_id_by_email, classes.name unique.
-- Also the submissions part of purge_expired (migration 0004_submissions): rows deleted,
-- students with submissions/<id>/ files queued for purge_storage.
-- Runs as one transaction and ends in ROLLBACK. Any failed expectation aborts with
-- 'FAIL <n>: …'. Success = 'ALL PURGE CHECKS PASSED'.
-- Local run (throwaway Postgres, see local_mock.sql), from supabase/tests:
--   psql -v ON_ERROR_STOP=1 -f local_mock.sql -f ../migrations/0001_schema.sql \
--        -f ../migrations/0002_hardening.sql -f ../migrations/0003_purge.sql \
--        -f ../migrations/0004_submissions.sql -f purge_check.sql
--
-- Fixed ids (only live inside this transaction):
--   E  = student in a class that ended 7 months ago (purged)   eeeeeeee-0000-4000-8000-00000000000e
--   K  = student in a class that ended 5 months ago (kept)     eeeeeeee-0000-4000-8000-00000000000f
--   Bd = student in a class that ended exactly 6 months ago (kept: end + 6 months = today, not < today)
--                                                               eeeeeeee-0000-4000-8000-0000000000bd
--   N  = student in a class without an end date (kept)         eeeeeeee-0000-4000-8000-0000000000aa
--   S  = expired class, only a submissions/<id>/ file (queued)  eeeeeeee-0000-4000-8000-00000000005a
--   R  = expired class, only a submissions row (purged)        eeeeeeee-0000-4000-8000-00000000005b

begin;

-- ---------------------------------------------------------------- setup (postgres)
insert into auth.users (instance_id, id, aud, role, email) values
  ('00000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-4000-8000-00000000000e', 'authenticated', 'authenticated', 'purge-e@purge-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-4000-8000-00000000000f', 'authenticated', 'authenticated', 'purge-k@purge-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-4000-8000-0000000000bd', 'authenticated', 'authenticated', 'purge-b@purge-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-4000-8000-0000000000aa', 'authenticated', 'authenticated', 'purge-n@purge-test.invalid');

create temp table _today on commit drop as select (now() at time zone 'Asia/Seoul')::date as d;

insert into public.classes (id, name, project_end_date) values
  ('cccccccc-0000-4000-8000-00000000000e', 'PURGE 끝난반', ((select d from _today) - interval '7 months')::date),
  ('cccccccc-0000-4000-8000-00000000000f', 'PURGE 진행반', ((select d from _today) - interval '5 months')::date),
  ('cccccccc-0000-4000-8000-0000000000bd', 'PURGE 경계반', ((select d from _today) - interval '6 months')::date),
  ('cccccccc-0000-4000-8000-0000000000aa', 'PURGE 무기한', null);
-- near a month end (e.g. today 08-31 → 02-28, + 6 months = 08-28) the exact boundary does not
-- exist; then use the next day so this class is still "not yet expired"
update public.classes set project_end_date = project_end_date + 1
where id = 'cccccccc-0000-4000-8000-0000000000bd'
  and project_end_date + interval '6 months' < (select d from _today);

insert into public.students (id, code, nickname, class_id, grade_group) values
  ('eeeeeeee-0000-4000-8000-00000000000e', 'PURGE-E', '이', 'cccccccc-0000-4000-8000-00000000000e', 'elem'),
  ('eeeeeeee-0000-4000-8000-00000000000f', 'PURGE-K', '케이', 'cccccccc-0000-4000-8000-00000000000f', 'elem'),
  ('eeeeeeee-0000-4000-8000-0000000000bd', 'PURGE-B', '비디', 'cccccccc-0000-4000-8000-0000000000bd', 'middle'),
  ('eeeeeeee-0000-4000-8000-0000000000aa', 'PURGE-N', '엔', 'cccccccc-0000-4000-8000-0000000000aa', 'high');

-- one invention + conversation per student
insert into public.inventions (student_id, title)
select id, 'purge 작품' from public.students where code like 'PURGE-%';
insert into public.conversations (student_id, title)
select id, 'purge 대화' from public.students where code like 'PURGE-%';

-- messages: each student 1 now (cost 0.25); E also on both sides of a KST month boundary:
--   2026-05-31 14:59:59 UTC = 05-31 23:59:59 KST → '2026-05' (cost 2)
--   2026-05-31 15:00:00 UTC = 06-01 00:00:00 KST → '2026-06' (cost 3)
insert into public.messages (student_id, feature, conversation_id, role, content, cost_usd, created_at)
select s.id, 'robot_chat', c.id, 'assistant', 'x', 0.25, now()
from public.students s join public.conversations c on c.student_id = s.id
where s.code like 'PURGE-%';
insert into public.messages (student_id, feature, role, content, cost_usd, created_at) values
  ('eeeeeeee-0000-4000-8000-00000000000e', 'invent', 'assistant', 'may', 2, '2026-05-31 14:59:59+00'),
  ('eeeeeeee-0000-4000-8000-00000000000e', 'moderation', 'internal', 'june', 3, '2026-05-31 15:00:00+00');

-- rows of deleted students (student_id null, kept for cost by 0002): one old (purged, cost
-- archived under 2025-01), one recent (kept); an old flag without a message (purged)
insert into public.messages (student_id, feature, role, content, cost_usd, created_at) values
  (null, 'robot_code', 'assistant', 'purge-orphan-old', 7, '2025-01-10 00:00:00+00'),
  (null, 'robot_code', 'assistant', 'purge-orphan-new', 0.125, now() - interval '1 day');
insert into public.flags (student_id, message_id, direction, reason, created_at)
select null, id, 'output', 'purge-orphan-old', '2025-01-10 00:00:00+00' from public.messages where content = 'purge-orphan-old';
insert into public.flags (student_id, message_id, direction, reason, created_at) values
  (null, null, 'input', 'purge-orphan-old-nomsg', '2025-01-10 00:00:00+00'),
  (null, null, 'input', 'purge-orphan-new-nomsg', now() - interval '1 day');

-- a flag per student, on its message
insert into public.flags (student_id, message_id, direction, reason)
select m.student_id, m.id, 'output', 'purge test' from public.messages m
join public.students s on s.id = m.student_id
where s.code like 'PURGE-%' and m.feature = 'robot_chat';

-- figures for E and K (SQL must leave them; purge_storage removes them through the Storage API)
insert into storage.objects (bucket_id, name) values
  ('figures', 'eeeeeeee-0000-4000-8000-00000000000e/inv/img.jpg'),
  ('figures', 'eeeeeeee-0000-4000-8000-00000000000f/inv/img.jpg');

-- submissions for E and K: a row each, and E's file in the submissions bucket
insert into public.submissions (student_id, path, file_name, ext, size_bytes) values
  ('eeeeeeee-0000-4000-8000-00000000000e', 'eeeeeeee-0000-4000-8000-00000000000e/11111111-0000-4000-8000-00000000000e.pdf', 'E 보고서.pdf', 'pdf', 1),
  ('eeeeeeee-0000-4000-8000-00000000000f', 'eeeeeeee-0000-4000-8000-00000000000f/11111111-0000-4000-8000-00000000000f.pdf', 'K 보고서.pdf', 'pdf', 1);
insert into storage.objects (bucket_id, name) values
  ('submissions', 'eeeeeeee-0000-4000-8000-00000000000e/11111111-0000-4000-8000-00000000000e.pdf');

-- sessions + refresh tokens for E and K (for revoke_sessions)
insert into auth.sessions (id, user_id) values
  ('55555555-0000-4000-8000-00000000000e', 'eeeeeeee-0000-4000-8000-00000000000e'),
  ('55555555-0000-4000-8000-0000000000e2', 'eeeeeeee-0000-4000-8000-00000000000e'),
  ('55555555-0000-4000-8000-00000000000f', 'eeeeeeee-0000-4000-8000-00000000000f');
insert into auth.refresh_tokens (token, user_id, session_id, revoked) values
  ('rt-e1', 'eeeeeeee-0000-4000-8000-00000000000e', '55555555-0000-4000-8000-00000000000e', false),
  ('rt-e2', 'eeeeeeee-0000-4000-8000-00000000000e', '55555555-0000-4000-8000-0000000000e2', false),
  ('rt-k', 'eeeeeeee-0000-4000-8000-00000000000f', '55555555-0000-4000-8000-00000000000f', false);

-- an earlier purge already archived $1 for 2026-06: the purge must add to it, not replace it
insert into public.cost_archive (month, cost_usd) values ('2026-06', 1)
on conflict (month) do update set cost_usd = public.cost_archive.cost_usd + 1;

-- baselines (the check must also hold on a database that already has rows)
create temp table _base on commit drop as select
  (select coalesce(sum(cost_usd), 0) from public.messages) + (select coalesce(sum(cost_usd), 0) from public.cost_archive) as total,
  public.cost_this_month() as month_cost,
  (select coalesce(sum(cost_usd), 0) from public.cost_archive where month = '2026-05') as may,
  (select coalesce(sum(cost_usd), 0) from public.cost_archive where month = '2026-06') as june,
  (select coalesce(sum(cost_usd), 0) from public.cost_archive where month = '2025-01') as jan25,
  (select coalesce(sum(cost_usd), 0) from public.cost_archive
    where month = to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM')) as cur,
  (select count(*) from public.messages m join public.students s on s.id = m.student_id where s.code in ('PURGE-K', 'PURGE-B', 'PURGE-N')) as other_msgs,
  (select count(*) from public.purge_queue) as queue;

-- ---------------------------------------------------------------- privileges + cron
do $$
begin
  if has_function_privilege('anon', 'public.purge_expired()', 'execute')
     or has_function_privilege('authenticated', 'public.purge_expired()', 'execute') then
    raise exception 'FAIL 1.1: purge_expired() is executable by anon/authenticated';
  end if;
  if has_function_privilege('anon', 'public.revoke_sessions(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.revoke_sessions(uuid)', 'execute') then
    raise exception 'FAIL 1.2: revoke_sessions() is executable by anon/authenticated';
  end if;
  if not has_function_privilege('service_role', 'public.purge_expired()', 'execute')
     or not has_function_privilege('service_role', 'public.revoke_sessions(uuid)', 'execute') then
    raise exception 'FAIL 1.3: service_role cannot execute purge_expired()/revoke_sessions()';
  end if;
  if has_table_privilege('anon', 'public.purge_queue', 'select')
     or has_table_privilege('authenticated', 'public.purge_queue', 'select')
     or has_table_privilege('authenticated', 'public.purge_queue', 'delete') then
    raise exception 'FAIL 1.4: purge_queue is open to anon/authenticated';
  end if;
  if not has_table_privilege('service_role', 'public.purge_queue', 'select')
     or not has_table_privilege('service_role', 'public.purge_queue', 'delete') then
    raise exception 'FAIL 1.5: service_role cannot read/clear purge_queue';
  end if;
  if (select count(*) from cron.job
      where jobname = 'purge-expired' and schedule = '0 18 * * *'
        and command = 'select public.purge_expired()') <> 1 then
    raise exception 'FAIL 1.6: daily 03:00 KST (18:00 UTC) cron job purge-expired missing';
  end if;
end $$;

-- ---------------------------------------------------------------- purge (as the service role)
set local role service_role;
create temp table _r1 on commit drop as select public.purge_expired() as cnt;
reset role;

do $$
declare
  E constant uuid := 'eeeeeeee-0000-4000-8000-00000000000e';
  n int; b record;
begin
  select * into b from _base;
  n := (select cnt from _r1);
  if n <> 1 then raise exception 'FAIL 2.1: purge_expired() = %, expected 1', n; end if;

  if (select count(*) from public.messages where student_id = E) <> 0 then raise exception 'FAIL 2.2: E messages left'; end if;
  if (select count(*) from public.flags where student_id = E) <> 0 then raise exception 'FAIL 2.3: E flags left'; end if;
  if (select count(*) from public.conversations where student_id = E) <> 0 then raise exception 'FAIL 2.4: E conversations left'; end if;
  if (select count(*) from public.inventions where student_id = E) <> 0 then raise exception 'FAIL 2.5: E inventions left'; end if;
  if (select count(*) from public.submissions where student_id = E) <> 0 then raise exception 'FAIL 2.5a: E submissions rows left'; end if;
  if (select count(*) from public.submissions where student_id = 'eeeeeeee-0000-4000-8000-00000000000f') <> 1 then
    raise exception 'FAIL 2.5b: K''s submissions row (class not expired) was purged';
  end if;

  -- cost kept, per KST month
  if (select coalesce(sum(cost_usd), 0) from public.cost_archive where month = '2026-05') <> b.may + 2 then
    raise exception 'FAIL 2.6: cost_archive 2026-05 not increased by 2';
  end if;
  if (select coalesce(sum(cost_usd), 0) from public.cost_archive where month = '2026-06') <> b.june + 3 then
    raise exception 'FAIL 2.7: cost_archive 2026-06 not increased by 3 (KST month boundary)';
  end if;
  if (select coalesce(sum(cost_usd), 0) from public.cost_archive
      where month = to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM')) <> b.cur + 0.25 then
    raise exception 'FAIL 2.8: cost_archive of this month not increased by 0.25';
  end if;
  if (select coalesce(sum(cost_usd), 0) from public.messages) + (select coalesce(sum(cost_usd), 0) from public.cost_archive) <> b.total then
    raise exception 'FAIL 2.9: total cost (messages + cost_archive) changed';
  end if;
  -- the monthly budget still sees E's cost of this month
  if public.cost_this_month() <> b.month_cost then
    raise exception 'FAIL 2.10: cost_this_month changed by the purge: % → %', b.month_cost, public.cost_this_month();
  end if;

  -- other classes untouched
  if (select count(*) from public.messages m join public.students s on s.id = m.student_id
      where s.code in ('PURGE-K', 'PURGE-B', 'PURGE-N')) <> b.other_msgs then
    raise exception 'FAIL 2.11: other students lost messages';
  end if;
  if (select count(*) from public.inventions i join public.students s on s.id = i.student_id
      where s.code in ('PURGE-K', 'PURGE-B', 'PURGE-N')) <> 3
     or (select count(*) from public.conversations c join public.students s on s.id = c.student_id
      where s.code in ('PURGE-K', 'PURGE-B', 'PURGE-N')) <> 3
     or (select count(*) from public.flags f join public.students s on s.id = f.student_id
      where s.code in ('PURGE-K', 'PURGE-B', 'PURGE-N')) <> 3 then
    raise exception 'FAIL 2.12: other students lost inventions/conversations/flags';
  end if;

  -- accounts stay; storage cleanup is queued, not done in SQL
  if (select count(*) from public.students where id = E and active) <> 1
     or (select count(*) from auth.users where id = E) <> 1 then
    raise exception 'FAIL 2.13: purge removed E''s account';
  end if;
  if (select count(*) from public.purge_queue) <> b.queue + 1
     or (select count(*) from public.purge_queue where student_id = E) <> 1 then
    raise exception 'FAIL 2.14: purge_queue does not hold exactly E';
  end if;
  if (select count(*) from storage.objects where bucket_id = 'figures' and name like 'eeeeeeee-%') <> 2 then
    raise exception 'FAIL 2.15: storage rows touched by SQL';
  end if;
  if (select count(*) from storage.objects where bucket_id = 'submissions' and name like 'eeeeeeee-%') <> 1 then
    raise exception 'FAIL 2.15a: submissions storage rows touched by SQL';
  end if;
end $$;

-- ---------------------------------------------------------------- rows of deleted students
do $$
declare b record;
begin
  select * into b from _base;
  if exists (select 1 from public.messages where content = 'purge-orphan-old')
     or exists (select 1 from public.flags where reason in ('purge-orphan-old', 'purge-orphan-old-nomsg')) then
    raise exception 'FAIL 2.16: old rows of deleted students (student_id null) not purged';
  end if;
  if not exists (select 1 from public.messages where content = 'purge-orphan-new')
     or not exists (select 1 from public.flags where reason = 'purge-orphan-new-nomsg') then
    raise exception 'FAIL 2.17: recent rows of deleted students were purged';
  end if;
  if (select coalesce(sum(cost_usd), 0) from public.cost_archive where month = '2025-01') <> b.jan25 + 7 then
    raise exception 'FAIL 2.18: cost of purged deleted-student rows not archived under 2025-01';
  end if;
end $$;

-- ---------------------------------------------------------------- second run: nothing left to purge
do $$
declare n int;
begin
  n := public.purge_expired();
  if n <> 0 then raise exception 'FAIL 3.1: second purge_expired() = %, expected 0', n; end if;
  if (select count(*) from public.purge_queue where student_id = 'eeeeeeee-0000-4000-8000-00000000000e') <> 1 then
    raise exception 'FAIL 3.2: queue entry for E duplicated or lost';
  end if;
  -- E writes again after the purge (account still works) → next run purges it again
  insert into public.inventions (student_id, title) values ('eeeeeeee-0000-4000-8000-00000000000e', 'again');
  n := public.purge_expired();
  if n <> 1 or (select count(*) from public.inventions where student_id = 'eeeeeeee-0000-4000-8000-00000000000e') <> 0 then
    raise exception 'FAIL 3.3: new data after a purge was not purged (n=%)', n;
  end if;
end $$;

-- ---------------------------------------------------------------- revoke_sessions (as the service role)
set local role service_role;
create temp table _r2 on commit drop as
  select public.revoke_sessions('eeeeeeee-0000-4000-8000-00000000000e') as cnt;
reset role;

do $$
begin
  if (select cnt from _r2) <> 2 then raise exception 'FAIL 4.1: revoke_sessions(E) = %, expected 2', (select cnt from _r2); end if;
  if (select count(*) from auth.sessions where user_id = 'eeeeeeee-0000-4000-8000-00000000000e') <> 0
     or (select count(*) from auth.refresh_tokens where user_id = 'eeeeeeee-0000-4000-8000-00000000000e') <> 0 then
    raise exception 'FAIL 4.2: E still has sessions / refresh tokens';
  end if;
  if (select count(*) from auth.sessions where user_id = 'eeeeeeee-0000-4000-8000-00000000000f') <> 1
     or (select count(*) from auth.refresh_tokens where user_id = 'eeeeeeee-0000-4000-8000-00000000000f') <> 1 then
    raise exception 'FAIL 4.3: revoke_sessions(E) touched K''s sessions';
  end if;
  if public.revoke_sessions(null) <> 0 then raise exception 'FAIL 4.4: revoke_sessions(null) <> 0'; end if;
end $$;

-- ---------------------------------------------------------------- set_budget_alert_month (atomic CAS)
create temp table _alert on commit drop as
  select value->>'budget_alert_sent_month' as prev, value - 'budget_alert_sent_month' as rest
  from public.settings where id = 1;
grant select on _alert to service_role;
set local role service_role;
create temp table _cas on commit drop as select
  public.set_budget_alert_month('2099-01', (select prev from _alert)) as claim1,
  public.set_budget_alert_month('2099-01', (select prev from _alert)) as claim2;
reset role;
do $$
declare a record; c record; v jsonb;
begin
  select * into a from _alert;
  select * into c from _cas;
  -- the two calls run in order: first wins, second sees '2099-01' ≠ expected
  if not c.claim1 or c.claim2 then raise exception 'FAIL 5.1: CAS results %, %', c.claim1, c.claim2; end if;
  select value into v from public.settings where id = 1;
  if v->>'budget_alert_sent_month' <> '2099-01' or v - 'budget_alert_sent_month' <> a.rest then
    raise exception 'FAIL 5.2: claim did not set only budget_alert_sent_month: %', v;
  end if;
  -- release back to the previous value (JSON null stays a key with null, never SQL NULL)
  if not public.set_budget_alert_month(a.prev, '2099-01') then raise exception 'FAIL 5.3: release failed'; end if;
  select value into v from public.settings where id = 1;
  if v is null or (v->>'budget_alert_sent_month') is distinct from a.prev or v - 'budget_alert_sent_month' <> a.rest then
    raise exception 'FAIL 5.4: release left %', v;
  end if;
  if public.set_budget_alert_month('2099-02', '1999-01') then raise exception 'FAIL 5.5: CAS with a wrong expected value succeeded'; end if;
  if has_function_privilege('anon', 'public.set_budget_alert_month(text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.set_budget_alert_month(text, text)', 'execute')
     or not has_function_privilege('service_role', 'public.set_budget_alert_month(text, text)', 'execute') then
    raise exception 'FAIL 5.6: set_budget_alert_month must be service_role only';
  end if;
end $$;

-- ---------------------------------------------------------------- classes.name unique, auth_user_id_by_email
do $$
declare ok boolean := false;
begin
  begin
    insert into public.classes (name) values ('PURGE 끝난반');
  exception when unique_violation then ok := true;
  end;
  if not ok then raise exception 'FAIL 6.1: duplicate class name accepted'; end if;
  if public.auth_user_id_by_email(' PURGE-E@Purge-Test.invalid ') is distinct from 'eeeeeeee-0000-4000-8000-00000000000e' then
    raise exception 'FAIL 6.2: auth_user_id_by_email did not find E';
  end if;
  if public.auth_user_id_by_email('nobody@purge-test.invalid') is not null then
    raise exception 'FAIL 6.3: auth_user_id_by_email found a missing user';
  end if;
  if has_function_privilege('anon', 'public.auth_user_id_by_email(text)', 'execute')
     or has_function_privilege('authenticated', 'public.auth_user_id_by_email(text)', 'execute')
     or not has_function_privilege('service_role', 'public.auth_user_id_by_email(text)', 'execute') then
    raise exception 'FAIL 6.4: auth_user_id_by_email must be service_role only';
  end if;
end $$;

-- ---------------------------------------------------------------- submissions only (0004)
-- S has nothing but a file under submissions/<S>/ → queued for purge_storage (like figures);
-- R has nothing but a submissions row → row deleted. Both in E's expired class.
insert into auth.users (instance_id, id, aud, role, email) values
  ('00000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-4000-8000-00000000005a', 'authenticated', 'authenticated', 'purge-s@purge-test.invalid'),
  ('00000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-4000-8000-00000000005b', 'authenticated', 'authenticated', 'purge-r@purge-test.invalid');
insert into public.students (id, code, nickname, class_id, grade_group) values
  ('eeeeeeee-0000-4000-8000-00000000005a', 'PURGE-S', '에스', 'cccccccc-0000-4000-8000-00000000000e', 'elem'),
  ('eeeeeeee-0000-4000-8000-00000000005b', 'PURGE-R', '알', 'cccccccc-0000-4000-8000-00000000000e', 'elem');
insert into storage.objects (bucket_id, name) values
  ('submissions', 'eeeeeeee-0000-4000-8000-00000000005a/x.pdf');
insert into public.submissions (student_id, path, file_name, ext, size_bytes) values
  ('eeeeeeee-0000-4000-8000-00000000005b', 'eeeeeeee-0000-4000-8000-00000000005b/11111111-0000-4000-8000-00000000005b.hwp', 'R.hwp', 'hwp', 1);

set local role service_role;
create temp table _r7 on commit drop as select public.purge_expired() as cnt;
reset role;

do $$
declare
  S constant uuid := 'eeeeeeee-0000-4000-8000-00000000005a';
  R constant uuid := 'eeeeeeee-0000-4000-8000-00000000005b';
  n int;
begin
  n := (select cnt from _r7);
  if n <> 2 then raise exception 'FAIL 7.1: purge_expired() = %, expected 2 (S and R)', n; end if;
  if (select count(*) from public.purge_queue where student_id in (S, R)) <> 2 then
    raise exception 'FAIL 7.2: S (submissions file) / R not queued for purge_storage';
  end if;
  if exists (select 1 from public.submissions where student_id = R) then
    raise exception 'FAIL 7.3: R''s submissions row not purged';
  end if;
  if (select count(*) from storage.objects where bucket_id = 'submissions' and name = S::text || '/x.pdf') <> 1 then
    raise exception 'FAIL 7.4: SQL touched S''s submissions file (purge_storage removes it)';
  end if;
  -- already queued → not counted again
  n := public.purge_expired();
  if n <> 0 then raise exception 'FAIL 7.5: purge_expired() after queueing S = %, expected 0', n; end if;
  -- K's row (class not expired) still there
  if (select count(*) from public.submissions where student_id = 'eeeeeeee-0000-4000-8000-00000000000f') <> 1 then
    raise exception 'FAIL 7.6: K''s submissions row was purged';
  end if;
end $$;

select 'ALL PURGE CHECKS PASSED' as result;
do $$ begin raise notice 'ALL PURGE CHECKS PASSED'; end $$;

rollback;
