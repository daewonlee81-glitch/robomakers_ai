-- robomakers-ai: student submissions box (작품 제출).
--  1. Private bucket `submissions` (20 MB a file, any mime type). Path <student_id>/<uuid>.<ext>.
--  2. public.submissions: one row per file (original name, ext, size, memo); the name must end
--     in the row's ext and hold no control / bidi characters or slashes. The page uploads the
--     object first, then inserts the row; when the insert fails it removes the object again.
--  3. can_submit(): active student (live session, see 0003) with a guardian consent date.
--  4. At most 20 rows per student: an AFTER INSERT trigger raises 'too_many' (P0001).
--  5. RLS: a student reads / inserts / deletes only own rows (insert needs can_submit());
--     the teacher reads and deletes every row. Nobody updates.
--  6. Storage policies for `submissions`: a student uploads only <own id>/<uuid>.<allowed ext>
--     (can_submit(), fewer than 21 objects in the folder: submission_object_count()), reads / deletes only the own folder while active; the teacher reads and
--     deletes everything. No update policy (no overwrite, no move).
--  7. purge_expired() also deletes the submissions rows of expired students and queues a
--     student whose submissions/<id>/ files remain (purge_storage removes them; SQL must not
--     delete storage rows). Deleting a student cascades to the rows; the admin function
--     already queues the student for purge_storage.
-- Allowed extensions (lower case, only these): hwp hwpx pdf docx pptx jpg jpeg png py ino llsp3 sb3.
-- 0002 locked default privileges: everything below grants explicitly.

-- ============================================================ 1. bucket

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('submissions', 'submissions', false, 20971520, null);

-- ============================================================ 2. table

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 200),
  ext text not null
    check (ext in ('hwp', 'hwpx', 'pdf', 'docx', 'pptx', 'jpg', 'jpeg', 'png', 'py', 'ino', 'llsp3', 'sb3')),
  -- client-reported, for display only; the bucket's file_size_limit is the real cap
  size_bytes integer not null check (size_bytes between 0 and 20971520),
  memo text not null default '' check (char_length(memo) <= 100),
  created_at timestamptz not null default now(),
  -- <student_id>/<uuid>.<ext>, in the student's own folder, ending in this row's ext
  constraint submissions_path_check check (
    path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z0-9]+$'
    and split_part(path, '/', 1) = student_id::text
    and path = split_part(path, '.', 1) || '.' || ext
  ),
  -- the name is downloaded as-is (download: file_name): it must end in this row's ext (any case),
  -- and carry no control characters, bidi marks / overrides / isolates, '/' or '\'
  constraint submissions_file_name_safe_check check (
    lower(right(file_name, char_length(ext) + 1)) = '.' || ext
    and file_name !~ '[[:cntrl:]\u0001-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069/\\]'
  )
);
create index submissions_student_created_idx on public.submissions (student_id, created_at desc);

alter table public.submissions enable row level security;

revoke all on public.submissions from public, anon, authenticated;
grant select, delete on public.submissions to authenticated;
-- id and created_at keep their defaults: a student cannot pick them
grant insert (student_id, path, file_name, ext, size_bytes, memo) on public.submissions to authenticated;
grant select, insert, delete on public.submissions to service_role;

-- ============================================================ 3. can_submit

create function public.can_submit()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_student()
    and exists (
      select 1 from public.students s
      where s.id = (select auth.uid()) and s.role = 'student' and s.consent_on is not null
    );
$$;

revoke all on function public.can_submit() from public, anon, service_role;
grant execute on function public.can_submit() to authenticated;

-- Number of objects in the caller's own submissions folder. Caps uploads that never get a
-- row (direct Storage API calls, a page that died between upload and insert): the storage
-- insert policy allows up to 21 objects, so the page's 21st upload still reaches 'too_many'
-- on the table insert and then removes the object. Counted once per statement; the Storage
-- API uploads one object per request.
create function public.submission_object_count()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from storage.objects o
  where o.bucket_id = 'submissions' and o.name like (select auth.uid())::text || '/%';
$$;

revoke all on function public.submission_object_count() from public, anon, service_role;
grant execute on function public.submission_object_count() to authenticated;

-- ============================================================ 4. 20 files per student

-- AFTER the row passed RLS and the checks (so it reveals nothing about other students' rows).
-- The student row lock serialises concurrent uploads of one student; under read committed the
-- count then sees the other transaction's committed rows plus this statement's own rows.
create function public.submissions_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.students s where s.id = new.student_id for no key update;
  if (select count(*) from public.submissions x where x.student_id = new.student_id) > 20 then
    raise exception 'too_many' using errcode = 'P0001';
  end if;
  return null;
end;
$$;

revoke all on function public.submissions_limit() from public, anon, authenticated, service_role;

create trigger submissions_limit after insert on public.submissions
  for each row execute function public.submissions_limit();

-- ============================================================ 5. table policies (no update)

create policy submissions_select on public.submissions
  for select to authenticated
  using (
    (student_id = (select auth.uid()) and (select public.is_active_student()))
    or (select public.is_teacher())
  );

create policy submissions_insert on public.submissions
  for insert to authenticated
  with check (
    student_id = (select auth.uid())
    and (select public.can_submit())
    and left(path, 37) = student_id::text || '/'
    and right(path, char_length(ext) + 1) = '.' || ext
  );

create policy submissions_delete on public.submissions
  for delete to authenticated
  using (
    (student_id = (select auth.uid()) and (select public.is_active_student()))
    or (select public.is_teacher())
  );

-- ============================================================ 6. storage policies (no update)

create policy submissions_objects_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'submissions'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text and (select public.is_active_student()))
      or (select public.is_teacher())
    )
  );

create policy submissions_objects_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'submissions'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(hwp|hwpx|pdf|docx|pptx|jpg|jpeg|png|py|ino|llsp3|sb3)$'
    and (select public.can_submit())
    and (select public.submission_object_count()) < 21
  );

create policy submissions_objects_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'submissions'
    and (
      ((storage.foldername(name))[1] = (select auth.uid())::text and (select public.is_active_student()))
      or (select public.is_teacher())
    )
  );

-- ============================================================ 7. purge_expired + submissions

-- Same as 0003 plus: submissions rows count and are deleted; a submissions/<id>/ file counts
-- like a figures file (only while the student is not already waiting in purge_queue).
create or replace function public.purge_expired()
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
  -- (storage files count only while the student is not already waiting in purge_queue)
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
      or exists (select 1 from public.submissions u where u.student_id = s.id)
      or (
        exists (
          select 1 from storage.objects o
          where o.bucket_id in ('figures', 'submissions') and o.name like s.id::text || '/%'
        )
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
  delete from public.submissions where student_id = any (v_ids);

  insert into public.purge_queue (student_id)
  select unnest(v_ids)
  on conflict (student_id) do nothing;

  return cardinality(v_ids);
end;
$$;
-- create or replace keeps the ACL from 0003 (service_role only)
