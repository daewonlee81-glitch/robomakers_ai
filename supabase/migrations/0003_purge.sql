-- robomakers-ai: retention purge and session revocation (Task 6).
--  1. purge_queue: students whose data was purged; the admin function's `purge_storage`
--     action removes their figures/<student_id>/ files through the Storage API (SQL must not
--     delete storage rows) and then clears the entry.
--  2. purge_expired(): for students of classes with project_end_date + 6 months < today (KST),
--     adds their messages' cost to cost_archive per KST month, then deletes their messages,
--     flags, conversations and inventions. Accounts (auth user + students row) stay.
--     Returns the number of students purged. Runs daily at 03:00 KST via pg_cron.
--  3. cost_this_month() also counts cost_archive of the current KST month, so a purge never
--     lowers the monthly budget figure.
--  4. revoke_sessions(user): deletes the user's auth sessions and refresh tokens, so a token
--     issued before a PIN reset is rejected by auth.getUser (Review Focus 5).
--  5. is_active_student() and save_invention() also require the token's session (session_id
--     claim) to still exist, so after a PIN reset the old token is refused by Storage and
--     PostgREST too, not only by the chat function (Review Focus 5).
--  6. set_budget_alert_month(): atomic compare-and-set of settings.value.budget_alert_sent_month.
--  7. auth_user_id_by_email(): lets the admin function recover an auth user left without a
--     students row; classes.name becomes unique (race-safe class lookup by name).
--  purge_expired() also removes rows of deleted students (student_id null) older than 6 months.
-- 0002 locked default privileges: everything below grants explicitly.

-- ============================================================ 1. purge queue

create table public.purge_queue (
  student_id uuid primary key,
  queued_at timestamptz not null default now()
);
alter table public.purge_queue enable row level security;
revoke all on public.purge_queue from public, anon, authenticated;
grant select, insert, delete on public.purge_queue to service_role;

-- ============================================================ 2. purge_expired

create function public.purge_expired()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  -- start (KST) of the day 6 months ago: rows of deleted students created before it go
  v_cutoff timestamptz := ((v_today - interval '6 months')::date)::timestamp at time zone 'Asia/Seoul';
  v_ids uuid[];
begin
  -- rows of deleted students (student_id null since 0002), archived the same way
  delete from public.flags where student_id is null and created_at < v_cutoff;
  with gone as (
    delete from public.messages where student_id is null and created_at < v_cutoff
    returning created_at, cost_usd
  )
  insert into public.cost_archive (month, cost_usd)
  select to_char(g.created_at at time zone 'Asia/Seoul', 'YYYY-MM'), sum(g.cost_usd)
  from gone g
  group by 1
  having sum(g.cost_usd) <> 0
  on conflict (month) do update set cost_usd = public.cost_archive.cost_usd + excluded.cost_usd;

  -- students of expired classes that still have something to delete
  -- (figures count only while the student is not already waiting in purge_queue)
  select coalesce(array_agg(s.id), '{}') into v_ids
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.role = 'student'
    and c.project_end_date is not null
    and c.project_end_date + interval '6 months' < v_today
    and (
      exists (select 1 from public.messages m where m.student_id = s.id)
      or exists (select 1 from public.flags f where f.student_id = s.id)
      or exists (select 1 from public.conversations x where x.student_id = s.id)
      or exists (select 1 from public.inventions i where i.student_id = s.id)
      or (
        exists (select 1 from storage.objects o where o.bucket_id = 'figures' and o.name like s.id::text || '/%')
        and not exists (select 1 from public.purge_queue q where q.student_id = s.id)
      )
    );

  if cardinality(v_ids) = 0 then
    return 0;
  end if;

  delete from public.flags where student_id = any (v_ids);

  -- archive exactly the cost of the rows deleted (KST month), added to what is there
  with gone as (
    delete from public.messages where student_id = any (v_ids)
    returning created_at, cost_usd
  )
  insert into public.cost_archive (month, cost_usd)
  select to_char(g.created_at at time zone 'Asia/Seoul', 'YYYY-MM'), sum(g.cost_usd)
  from gone g
  group by 1
  having sum(g.cost_usd) <> 0
  on conflict (month) do update set cost_usd = public.cost_archive.cost_usd + excluded.cost_usd;

  delete from public.conversations where student_id = any (v_ids);
  delete from public.inventions where student_id = any (v_ids);

  insert into public.purge_queue (student_id)
  select unnest(v_ids)
  on conflict (student_id) do nothing;

  return cardinality(v_ids);
end;
$$;

revoke all on function public.purge_expired() from public, anon, authenticated;
grant execute on function public.purge_expired() to service_role;

-- ============================================================ 3. cost_this_month + archive

create or replace function public.cost_this_month()
returns numeric
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  if current_user = 'authenticated' and not public.is_teacher() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (
    select coalesce(sum(m.cost_usd), 0) from public.messages m
    where m.created_at >= v_month_start
      and m.created_at < (date_trunc('month', now() at time zone 'Asia/Seoul') + interval '1 month') at time zone 'Asia/Seoul'
  ) + (
    select coalesce(sum(a.cost_usd), 0) from public.cost_archive a
    where a.month = to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM')
  );
end;
$$;
-- create or replace keeps the ACL from 0001 (authenticated + service_role)

-- ============================================================ 4. revoke_sessions

create function public.revoke_sessions(p_user uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if p_user is null then
    return 0;
  end if;
  delete from auth.refresh_tokens where user_id = p_user::text;
  delete from auth.sessions where user_id = p_user;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.revoke_sessions(uuid) from public, anon, authenticated;
grant execute on function public.revoke_sessions(uuid) to service_role;

-- ============================================================ 5. session must still exist

create or replace function public.is_active_student()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.students s
    where s.id = (select auth.uid()) and s.active
  ) and exists (
    select 1 from auth.sessions x
    where x.id = nullif((select auth.jwt()) ->> 'session_id', '')::uuid
      and x.user_id = (select auth.uid())
  );
$$;
-- create or replace keeps the ACL from 0002 (authenticated only)

create or replace function public.save_invention(p_id uuid, p_data jsonb, p_title text, p_expected timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_title text := left(coalesce(p_title, ''), 200);
  v_rows int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from public.students s where s.id = v_uid and s.active)
     or not exists (
       select 1 from auth.sessions x
       where x.id = nullif(auth.jwt() ->> 'session_id', '')::uuid and x.user_id = v_uid
     ) then
    raise exception 'not_active' using errcode = '42501';
  end if;
  if p_id is null then
    raise exception 'invalid_id' using errcode = '22023';
  end if;
  if jsonb_typeof(v_data) <> 'object' then
    raise exception 'invalid_data' using errcode = '22023';
  end if;
  v_data := v_data - array['name', 'school', 'teacher'];
  if octet_length(v_data::text) > 1000000 then
    raise exception 'too_large' using errcode = '22023';
  end if;

  if p_expected is null then
    insert into public.inventions (id, student_id, title, data, created_at, updated_at)
    values (p_id, v_uid, v_title, v_data, v_now, v_now)
    on conflict (id) do nothing;
  else
    update public.inventions
       set data = v_data, title = v_title, updated_at = v_now
     where id = p_id and student_id = v_uid and updated_at = p_expected;
  end if;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'conflict' using errcode = 'P0001';
  end if;
  return v_now;
end;
$$;
-- create or replace keeps the ACL from 0001 (authenticated only)

-- ============================================================ 6. budget alert month (atomic CAS)

-- Sets settings.value.budget_alert_sent_month = p_month (null → JSON null) only if it is
-- currently p_expected (null matches JSON null or a missing key). True when it was set.
create function public.set_budget_alert_month(p_month text, p_expected text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  update public.settings
     set value = jsonb_set(value, '{budget_alert_sent_month}', coalesce(to_jsonb(p_month), 'null'::jsonb), true)
   where id = 1
     and (value ->> 'budget_alert_sent_month') is not distinct from p_expected;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

revoke all on function public.set_budget_alert_month(text, text) from public, anon, authenticated;
grant execute on function public.set_budget_alert_month(text, text) to service_role;

-- ============================================================ 7. account recovery + unique class names

create function public.auth_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u where lower(u.email) = lower(trim(p_email)) limit 1;
$$;

revoke all on function public.auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_id_by_email(text) to service_role;

alter table public.classes add constraint classes_name_key unique (name);

-- ============================================================ 8. daily schedule (03:00 KST = 18:00 UTC)

-- pg_cron exists on Supabase; a local test database provides a cron.schedule stand-in instead
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
end $$;

select cron.schedule('purge-expired', '0 18 * * *', 'select public.purge_expired()');
