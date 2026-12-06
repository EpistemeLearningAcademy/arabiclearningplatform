-- Kalimati Arabic LMS: database, security rules (RLS) and one helper function.
-- Run once in Supabase > SQL Editor (or `supabase db push`). Safe to re-run: every statement checks before it creates.
--
-- Security model in one paragraph: students can only READ their own progress and attempts. They cannot write anything and cannot read
-- lessons, questions or answer keys directly. The Edge Function `arabic` (service role) checks access and lesson order, releases content,
-- grades quizzes and writes progress. Staff (admin, content_editor, teacher) manage content through these tables.

-- ============================================================ people
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  full_name  text not null default '',
  role       text not null default 'student' check (role in ('student', 'teacher', 'content_editor', 'admin')),
  class_id   text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- Every new sign-up becomes a student. Roles are changed only by an admin in the dashboard (see docs/supabase-setup.md).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Role check used by the policies below. security definer lets it read profiles without triggering the profiles policies again.
create or replace function public.is_staff(allowed text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.role = any (allowed));
$$;

-- ============================================================ settings and access
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
-- Arabic learning starts OFF. mode: free | restricted | enrolment
insert into public.app_settings (key, value) values ('arabic', '{"enabled": false, "mode": "restricted"}') on conflict (key) do nothing;

-- id convention: 'user_<profile uuid>' or 'class_<class id>'. level_ids ['*'] = every level.
create table if not exists public.access_grants (
  id         text primary key,
  kind       text not null check (kind in ('user', 'class')),
  target_id  text not null,
  level_ids  text[] not null default array['*'],
  revoked    boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ============================================================ curriculum
create table if not exists public.levels (
  id                  text primary key check (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  title               text not null,
  sort_order          int  not null default 0,
  published           boolean not null default false,
  final_assessment_id text
);

create table if not exists public.level_items (
  level_id      text not null references public.levels (id) on delete cascade,
  id            text not null check (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  position      int  not null default 0,
  type          text not null check (type in ('lesson', 'activity', 'assessment')),
  title         text not null,
  mandatory     boolean not null default true,
  min_seconds   int  not null default 0,
  assessment_id text,
  primary key (level_id, id)
);

-- Lesson content keeps the shape of the original app's lesson files: title, objectives, explanation, examples, practice, summary, video.
create table if not exists public.lessons (
  id         text primary key check (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  content    jsonb not null default '{}'::jsonb,
  published  boolean not null default false,
  version    int not null default 1,
  updated_at timestamptz not null default now()
);

create table if not exists public.assessments (
  id               text primary key check (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  title            text not null,
  pass_mark        numeric not null default 70 check (pass_mark between 0 and 100),
  max_attempts     int not null default 0,      -- 0 = unlimited
  cooldown_minutes int not null default 0,
  time_limit_sec   int not null default 0,      -- 0 = no limit
  reveal           text not null default 'after_pass' check (reveal in ('none', 'after_pass', 'always')),
  published        boolean not null default false,
  questions        jsonb not null default '[]'::jsonb   -- public question data only; answers live in assessment_keys
);
create table if not exists public.assessment_keys (
  assessment_id text primary key references public.assessments (id) on delete cascade,
  answers       jsonb not null default '{}'::jsonb
);

-- ============================================================ learner records (written only by the Edge Function)
create table if not exists public.progress (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  version    int not null default 1,
  updated_at timestamptz not null default now()
);
create table if not exists public.attempts (
  id            text primary key,               -- '<user uuid>_<assessment id>_<attempt number>'
  user_id       uuid not null references auth.users (id) on delete cascade,
  assessment_id text not null,
  attempt_no    int  not null,
  status        text not null check (status in ('in_progress', 'submitted', 'pending_review')),
  data          jsonb not null default '{}'::jsonb,
  version       int not null default 1,
  updated_at    timestamptz not null default now()
);
create index if not exists attempts_user_idx on public.attempts (user_id, assessment_id);
create index if not exists attempts_review_idx on public.attempts (status) where status = 'pending_review';

create table if not exists public.audit_log (
  id     bigint generated always as identity primary key,
  actor  uuid,
  action text not null,
  target text,
  detail text,
  at     timestamptz not null default now()
);

-- ============================================================ row level security
alter table public.profiles        enable row level security;
alter table public.app_settings    enable row level security;
alter table public.access_grants   enable row level security;
alter table public.levels          enable row level security;
alter table public.level_items     enable row level security;
alter table public.lessons         enable row level security;
alter table public.assessments     enable row level security;
alter table public.assessment_keys enable row level security;
alter table public.progress        enable row level security;
alter table public.attempts        enable row level security;
alter table public.audit_log       enable row level security;

-- Nothing is open to visitors who are not signed in.
revoke all on all tables in schema public from anon;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_staff(array['admin', 'teacher']));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
-- Learners may change ONLY their own name: role, class and active are not updatable by clients, even by their owner.
revoke update on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;

drop policy if exists settings_read on public.app_settings;
create policy settings_read on public.app_settings for select to authenticated using (true);
drop policy if exists settings_admin on public.app_settings;
create policy settings_admin on public.app_settings for all to authenticated
  using (public.is_staff(array['admin'])) with check (public.is_staff(array['admin']));

drop policy if exists grants_admin on public.access_grants;
create policy grants_admin on public.access_grants for all to authenticated
  using (public.is_staff(array['admin', 'teacher'])) with check (public.is_staff(array['admin', 'teacher']));

drop policy if exists levels_staff on public.levels;
create policy levels_staff on public.levels for all to authenticated
  using (public.is_staff(array['admin', 'content_editor'])) with check (public.is_staff(array['admin', 'content_editor']));
drop policy if exists level_items_staff on public.level_items;
create policy level_items_staff on public.level_items for all to authenticated
  using (public.is_staff(array['admin', 'content_editor'])) with check (public.is_staff(array['admin', 'content_editor']));
drop policy if exists lessons_staff on public.lessons;
create policy lessons_staff on public.lessons for all to authenticated
  using (public.is_staff(array['admin', 'content_editor'])) with check (public.is_staff(array['admin', 'content_editor']));
drop policy if exists assessments_staff on public.assessments;
create policy assessments_staff on public.assessments for all to authenticated
  using (public.is_staff(array['admin', 'content_editor'])) with check (public.is_staff(array['admin', 'content_editor']));
drop policy if exists keys_staff on public.assessment_keys;
create policy keys_staff on public.assessment_keys for all to authenticated
  using (public.is_staff(array['admin', 'content_editor'])) with check (public.is_staff(array['admin', 'content_editor']));

-- Progress and attempts: read your own; staff read all. There is NO insert/update/delete policy, so clients can never write them.
drop policy if exists progress_read on public.progress;
create policy progress_read on public.progress for select to authenticated
  using (user_id = auth.uid() or public.is_staff(array['admin', 'teacher']));
drop policy if exists attempts_read on public.attempts;
create policy attempts_read on public.attempts for select to authenticated
  using (user_id = auth.uid() or public.is_staff(array['admin', 'teacher']));
revoke insert, update, delete on public.progress, public.attempts from authenticated;

drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated using (public.is_staff(array['admin']));
revoke insert, update, delete on public.audit_log from authenticated;

-- ============================================================ atomic save used by the Edge Function
-- Saves progress and (optionally) one attempt in ONE transaction, only if nobody changed them since they were read.
-- version 0 means "must not exist yet". Raises 'conflict' (and saves nothing) when the versions no longer match.
create or replace function public.arabic_commit(
  p_user uuid, p_progress jsonb, p_progress_version int,
  p_attempt_id text, p_attempt jsonb, p_attempt_version int
) returns void
language plpgsql security definer set search_path = '' as $$
declare rc int;
begin
  if p_progress is not null then
    if p_progress_version = 0 then
      insert into public.progress (user_id, data, version) values (p_user, p_progress, 1) on conflict (user_id) do nothing;
    else
      update public.progress set data = p_progress, version = version + 1, updated_at = now()
       where user_id = p_user and version = p_progress_version;
    end if;
    get diagnostics rc = row_count;
    if rc = 0 then raise exception 'conflict'; end if;
  end if;

  if p_attempt_id is not null then
    if p_attempt_version = 0 then
      insert into public.attempts (id, user_id, assessment_id, attempt_no, status, data)
      values (p_attempt_id, p_user, p_attempt ->> 'assessmentId', (p_attempt ->> 'n')::int, p_attempt ->> 'status', p_attempt)
      on conflict (id) do nothing;
    else
      update public.attempts set status = p_attempt ->> 'status', data = p_attempt, version = version + 1, updated_at = now()
       where id = p_attempt_id and version = p_attempt_version;
    end if;
    get diagnostics rc = row_count;
    if rc = 0 then raise exception 'conflict'; end if;
  end if;
end $$;

revoke all on function public.arabic_commit(uuid, jsonb, int, text, jsonb, int) from public, anon, authenticated;
grant execute on function public.arabic_commit(uuid, jsonb, int, text, jsonb, int) to service_role;
