-- robomakers-ai: schema, access rules (RLS), storage and settings.
-- Students read only their own rows; teacher (is_teacher()) reads everything;
-- every write except save_invention() and the student's own figures goes through the service role.
-- No real names / contacts / schools are stored (name, school, teacher stay in the browser).

-- ============================================================ tables

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  project_end_date date,
  created_at timestamptz not null default now()
);

create table public.students (
  id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique,
  nickname text not null default '',
  class_id uuid references public.classes (id) on delete set null,
  grade_group text check (grade_group in ('elem', 'middle', 'high')),
  role text not null default 'student' check (role in ('student', 'teacher')),
  active boolean not null default true,
  consent_on date,
  daily_limits jsonb,
  created_at timestamptz not null default now()
);
create index students_class_id_idx on public.students (class_id);

-- updated_at is set only by save_invention(); the server writes `ai` without touching it,
-- so there is deliberately no generic updated_at trigger on this table.
create table public.inventions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  title text not null default '',
  data jsonb not null default '{}',
  ai jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index inventions_student_updated_idx on public.inventions (student_id, updated_at desc);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  title text not null default '',
  summary text,
  summarized_upto int not null default 0,
  created_at timestamptz not null default now()
);
create index conversations_student_idx on public.conversations (student_id, created_at desc);

-- role 'internal' = cost record of a moderation / summary call (content holds only the verdict)
create table public.messages (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  feature text not null check (feature in ('invent', 'robot_chat', 'robot_code', 'moderation', 'summary')),
  conversation_id uuid references public.conversations (id) on delete set null,
  invention_id uuid references public.inventions (id) on delete set null,
  step_id text,
  role text not null check (role in ('user', 'assistant', 'internal')),
  content text not null default '',
  model text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  blocked boolean not null default false,
  created_at timestamptz not null default now()
);
create index messages_usage_idx on public.messages (student_id, feature, created_at);
create index messages_created_idx on public.messages (created_at);
create index messages_conversation_idx on public.messages (conversation_id, id);
create index messages_invention_idx on public.messages (invention_id);

create table public.flags (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  message_id bigint references public.messages (id) on delete cascade,
  direction text not null check (direction in ('input', 'output')),
  reason text not null,
  reviewed boolean not null default false,
  created_at timestamptz not null default now()
);
create index flags_student_idx on public.flags (student_id);
create index flags_message_idx on public.flags (message_id);
create index flags_unreviewed_idx on public.flags (created_at) where not reviewed;

create table public.settings (
  id int primary key default 1 check (id = 1),
  value jsonb not null
);

-- monthly cost kept after the retention purge deletes old messages (KST month 'YYYY-MM')
create table public.cost_archive (
  month text primary key check (month ~ '^\d{4}-\d{2}$'),
  cost_usd numeric not null default 0
);

-- same keys/values as DEFAULT_SETTINGS in supabase/functions/_shared/types.ts
insert into public.settings (id, value) values (1, '{
  "models": {"haiku": "claude-haiku-5-5", "sonnet": "claude-sonnet-5-5"},
  "daily_limits": {"invent": 30, "robot_chat": 60, "robot_code": 15},
  "hours": {"start": 7, "end": 23},
  "monthly_budget_usd": 40,
  "max_input_chars": 12000,
  "budget_alert_sent_month": null
}'::jsonb);

-- ============================================================ privileges
-- Only SELECT is granted to signed-in users; RLS narrows it. anon gets nothing.
-- service_role keeps Supabase's default full access (and bypasses RLS).

revoke all on public.classes, public.students, public.inventions, public.conversations,
  public.messages, public.flags, public.settings, public.cost_archive
  from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;

grant select on public.classes, public.students, public.inventions, public.conversations,
  public.messages, public.flags, public.settings, public.cost_archive
  to authenticated;

alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.inventions enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.flags enable row level security;
alter table public.settings enable row level security;
alter table public.cost_archive enable row level security;

-- ============================================================ helper functions

-- security definer so policies on students can call it without recursing into students' RLS
create function public.is_teacher()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.students s
    where s.id = (select auth.uid()) and s.role = 'teacher' and s.active
  );
$$;

-- Number of the student's counted requests for a feature today (KST calendar day):
-- role = 'user', not blocked. Security invoker: callers only see rows RLS lets them see,
-- and a student may only ask about themselves.
create function public.usage_today(p_student uuid, p_feature text)
returns int
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  if current_user = 'authenticated'
     and p_student is distinct from (select auth.uid())
     and not public.is_teacher() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (
    select count(*)::int from public.messages m
    where m.student_id = p_student
      and m.feature = p_feature
      and m.role = 'user'
      and not m.blocked
      and m.created_at >= v_day_start
      and m.created_at < v_day_start + interval '1 day'
  );
end;
$$;

-- Academy cost of the current KST calendar month (sum of messages.cost_usd).
-- Service role / teacher only.
create function public.cost_this_month()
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
  );
end;
$$;

-- The only way a student writes inventions.
--   p_expected null     → insert a new row for auth.uid(); id already exists → 'conflict'
--   p_expected not null → update only the caller's row whose updated_at = p_expected, else 'conflict'
-- Returns the new updated_at (clock_timestamp, so two saves in one transaction differ).
-- name / school / teacher are stripped from p_data (they stay in the browser only).
create function public.save_invention(p_id uuid, p_data jsonb, p_title text, p_expected timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_rows int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from public.students s where s.id = v_uid and s.active) then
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
    values (p_id, v_uid, coalesce(p_title, ''), v_data, v_now, v_now)
    on conflict (id) do nothing;
  else
    update public.inventions
       set data = v_data, title = coalesce(p_title, ''), updated_at = v_now
     where id = p_id and student_id = v_uid and updated_at = p_expected;
  end if;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'conflict' using errcode = 'P0001';
  end if;
  return v_now;
end;
$$;

-- Make an existing auth user (created by hand in the dashboard) the teacher.
-- Service role / SQL editor only.
create function public.promote_teacher(p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select u.id into v_id from auth.users u where lower(u.email) = lower(trim(p_email));
  if v_id is null then
    raise exception 'no auth user with email %', p_email;
  end if;
  insert into public.students (id, code, nickname, role, active)
  values (v_id, 'TEACHER', '강사', 'teacher', true)
  on conflict (id) do update set code = 'TEACHER', role = 'teacher', active = true;
  return v_id;
end;
$$;

revoke all on function public.is_teacher() from public, anon;
revoke all on function public.usage_today(uuid, text) from public, anon;
revoke all on function public.cost_this_month() from public, anon;
revoke all on function public.save_invention(uuid, jsonb, text, timestamptz) from public, anon;
revoke all on function public.promote_teacher(text) from public, anon, authenticated;

grant execute on function public.is_teacher() to authenticated, service_role;
grant execute on function public.usage_today(uuid, text) to authenticated, service_role;
grant execute on function public.cost_this_month() to authenticated, service_role;
grant execute on function public.save_invention(uuid, jsonb, text, timestamptz) to authenticated;
grant execute on function public.promote_teacher(text) to service_role;

-- ============================================================ policies (select only)

create policy classes_select on public.classes
  for select to authenticated
  using (
    id = (select s.class_id from public.students s where s.id = (select auth.uid()))
    or (select public.is_teacher())
  );

create policy students_select on public.students
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_teacher()));

create policy inventions_select on public.inventions
  for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_teacher()));

create policy conversations_select on public.conversations
  for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_teacher()));

create policy messages_select on public.messages
  for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_teacher()));

create policy flags_select on public.flags
  for select to authenticated
  using ((select public.is_teacher()));

create policy settings_select on public.settings
  for select to authenticated
  using ((select public.is_teacher()));

create policy cost_archive_select on public.cost_archive
  for select to authenticated
  using ((select public.is_teacher()));

-- ============================================================ storage: figures
-- Path <student_id>/<invention_id>/<sImg|img>.jpg. A student reads/writes/deletes only
-- under their own first folder; the teacher reads everything.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('figures', 'figures', false, 5242880, array['image/jpeg']);

create policy figures_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'figures'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_teacher()))
  );

create policy figures_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'figures' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy figures_update on storage.objects
  for update to authenticated
  using (bucket_id = 'figures' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'figures' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy figures_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'figures' and (storage.foldername(name))[1] = (select auth.uid())::text);
