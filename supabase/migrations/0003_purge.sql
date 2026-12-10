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
  v_ids uuid[];
begin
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

-- ============================================================ 5. daily schedule (03:00 KST = 18:00 UTC)

-- pg_cron exists on Supabase; a local test database provides a cron.schedule stand-in instead
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
end $$;

select cron.schedule('purge-expired', '0 18 * * *', 'select public.purge_expired()');
