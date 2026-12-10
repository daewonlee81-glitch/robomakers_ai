-- robomakers-ai: hardening after Task 1 review.
--  1. figures storage: only an active student (or the teacher, for reading) gets access,
--     so a suspended student's still-valid token cannot read/upload/overwrite/delete (Review Focus 5).
--  2. Deleting a student keeps their messages/flags (student_id → null), so cost_this_month
--     and the monthly budget are not lowered by a delete.
--  3. save_invention caps the title at 200 characters.
--  4. Future tables / sequences / functions in public start without anon (and, for tables,
--     authenticated) access; each later migration grants what it needs explicitly.

-- ============================================================ 1. active-student helper + storage

create function public.is_active_student()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.students s
    where s.id = (select auth.uid()) and s.active
  );
$$;

revoke all on function public.is_active_student() from public, anon, service_role;
grant execute on function public.is_active_student() to authenticated;

drop policy figures_select on storage.objects;
drop policy figures_insert on storage.objects;
drop policy figures_update on storage.objects;
drop policy figures_delete on storage.objects;

create policy figures_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'figures'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text and (select public.is_active_student()))
      or (select public.is_teacher())
    )
  );

create policy figures_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'figures'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_student())
  );

create policy figures_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'figures'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_student())
  )
  with check (
    bucket_id = 'figures'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_student())
  );

create policy figures_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'figures'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_student())
  );

-- ============================================================ 2. keep cost rows when a student is deleted

alter table public.messages alter column student_id drop not null;
alter table public.messages drop constraint messages_student_id_fkey;
alter table public.messages add constraint messages_student_id_fkey
  foreign key (student_id) references public.students (id) on delete set null;

alter table public.flags alter column student_id drop not null;
alter table public.flags drop constraint flags_student_id_fkey;
alter table public.flags add constraint flags_student_id_fkey
  foreign key (student_id) references public.students (id) on delete set null;

-- ============================================================ 3. save_invention: title cap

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

-- create or replace keeps the ACL from 0001 (authenticated + service_role; no public/anon)

-- ============================================================ 4. future objects start locked

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon;
-- the built-in PUBLIC execute default can only be revoked globally (not per schema)
alter default privileges revoke execute on functions from public;
