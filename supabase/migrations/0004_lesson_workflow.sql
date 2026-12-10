-- Lesson workflow: drafts, review, publishing and version history. Safe to re-run.
--
--  * `content`  = the LIVE lesson (what learners get). It never changes except through lesson_publish / lesson_create / lessons_import.
--  * `draft`    = unpublished edits. Editing a live lesson never changes what learners see until an administrator publishes.
--  * every published version is kept in lesson_versions, so any version can be brought back.
--  * progress is stored by lesson id, so publishing a new version never erases anyone's progress.
-- Clients can no longer write the lessons table directly; they call the functions below, which check the person's role.

alter table public.lessons add column if not exists draft            jsonb;
alter table public.lessons add column if not exists draft_status     text not null default 'none' check (draft_status in ('none', 'draft', 'in_review'));
alter table public.lessons add column if not exists draft_by         uuid;
alter table public.lessons add column if not exists draft_updated_at timestamptz;

create table if not exists public.lesson_versions (
  id         bigint generated always as identity primary key,
  lesson_id  text not null references public.lessons (id) on delete cascade,
  version    int  not null,
  content    jsonb not null,
  note       text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (lesson_id, version)
);
alter table public.lesson_versions enable row level security;
drop policy if exists lesson_versions_read on public.lesson_versions;
create policy lesson_versions_read on public.lesson_versions for select to authenticated using (public.is_staff(array['admin', 'content_editor']));
revoke all on public.lesson_versions from anon;
revoke insert, update, delete on public.lesson_versions from authenticated;

-- Existing lessons: record the current content as their first history entry.
insert into public.lesson_versions (lesson_id, version, content, note)
select l.id, l.version, l.content, 'Before workflow' from public.lessons l
on conflict (lesson_id, version) do nothing;

-- No direct writes to lessons from the browser (read stays, through the existing staff policy).
revoke insert, update, delete on public.lessons from authenticated;

-- ---------------------------------------------------------------- functions (each one checks the caller's role)
create or replace function public.lesson_save_draft(p_id text, p_content jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff(array['admin', 'content_editor']) then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_content) <> 'object' or length(p_content::text) > 300000 then raise exception 'invalid lesson'; end if;
  update public.lessons set draft = p_content, draft_status = 'draft', draft_by = auth.uid(), draft_updated_at = now() where id = p_id;
  if not found then raise exception 'lesson not found'; end if;
end $$;

create or replace function public.lesson_submit_review(p_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff(array['admin', 'content_editor']) then raise exception 'not allowed'; end if;
  update public.lessons set draft_status = 'in_review', draft_updated_at = now() where id = p_id and draft is not null;
  if not found then raise exception 'there is no draft to submit'; end if;
end $$;

create or replace function public.lesson_discard_draft(p_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff(array['admin', 'content_editor']) then raise exception 'not allowed'; end if;
  update public.lessons set draft = null, draft_status = 'none', draft_by = null, draft_updated_at = null where id = p_id;
end $$;

-- Only an administrator publishes. The draft becomes the live lesson, the version number goes up and the old live text stays in history.
create or replace function public.lesson_publish(p_id text, p_note text default '') returns int
language plpgsql security definer set search_path = '' as $$
declare d jsonb; v int;
begin
  if not public.is_staff(array['admin']) then raise exception 'not allowed'; end if;
  select draft, version into d, v from public.lessons where id = p_id for update;
  if not found then raise exception 'lesson not found'; end if;
  if d is null then raise exception 'there is no draft to publish'; end if;
  update public.lessons set content = d, version = v + 1, published = true, draft = null, draft_status = 'none', draft_by = null, draft_updated_at = null, updated_at = now() where id = p_id;
  insert into public.lesson_versions (lesson_id, version, content, note, created_by) values (p_id, v + 1, d, left(coalesce(p_note, ''), 300), auth.uid());
  insert into public.audit_log (actor, action, target, detail) values (auth.uid(), 'arabic.lesson.publish', p_id, 'version ' || (v + 1));
  return v + 1;
end $$;

-- Puts an older version back into the draft (it does not change the live lesson until published).
create or replace function public.lesson_restore(p_id text, p_version int) returns void
language plpgsql security definer set search_path = '' as $$
declare c jsonb;
begin
  if not public.is_staff(array['admin', 'content_editor']) then raise exception 'not allowed'; end if;
  select content into c from public.lesson_versions where lesson_id = p_id and version = p_version;
  if not found then raise exception 'version not found'; end if;
  update public.lessons set draft = c, draft_status = 'draft', draft_by = auth.uid(), draft_updated_at = now() where id = p_id;
end $$;

create or replace function public.lesson_create(p_id text, p_content jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff(array['admin', 'content_editor']) then raise exception 'not allowed'; end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,80}$' then raise exception 'invalid lesson id'; end if;
  if jsonb_typeof(p_content) <> 'object' then raise exception 'invalid lesson'; end if;
  if exists (select 1 from public.lessons where id = p_id) then raise exception 'a lesson with this id already exists'; end if;
  insert into public.lessons (id, content, published, version) values (p_id, p_content, false, 1);
  insert into public.lesson_versions (lesson_id, version, content, note, created_by) values (p_id, 1, p_content, 'Created', auth.uid());
end $$;

-- Show or hide lessons from learners (administrator only).
create or replace function public.lesson_set_visible(p_ids text[], p_visible boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff(array['admin']) then raise exception 'not allowed'; end if;
  update public.lessons set published = p_visible, updated_at = now() where id = any (p_ids);
end $$;

-- Import used by the Import tab: new lessons are added unpublished; lessons whose text differs from the live copy become DRAFTS
-- (so an import can never silently overwrite published text); identical lessons are left alone.
create or replace function public.lessons_import(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; lid text; cur jsonb; n_new int := 0; n_draft int := 0; n_same int := 0;
begin
  if not public.is_staff(array['admin', 'content_editor']) then raise exception 'not allowed'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    lid := r ->> 'id';
    if lid is null or lid !~ '^[A-Za-z0-9_-]{1,80}$' or jsonb_typeof(r -> 'content') <> 'object' then continue; end if;
    select content into cur from public.lessons where id = lid;
    if not found then
      insert into public.lessons (id, content, published, version) values (lid, r -> 'content', false, 1);
      insert into public.lesson_versions (lesson_id, version, content, note, created_by) values (lid, 1, r -> 'content', 'Imported', auth.uid());
      n_new := n_new + 1;
    elsif cur = r -> 'content' then
      n_same := n_same + 1;
    else
      update public.lessons set draft = r -> 'content', draft_status = 'draft', draft_by = auth.uid(), draft_updated_at = now() where id = lid;
      n_draft := n_draft + 1;
    end if;
  end loop;
  return jsonb_build_object('created', n_new, 'drafted', n_draft, 'unchanged', n_same);
end $$;

-- Only signed-in people may call these (each function still checks the role itself).
revoke all on function public.lesson_save_draft(text, jsonb), public.lesson_submit_review(text), public.lesson_discard_draft(text), public.lesson_publish(text, text),
  public.lesson_restore(text, int), public.lesson_create(text, jsonb), public.lesson_set_visible(text[], boolean), public.lessons_import(jsonb) from public, anon;
grant execute on function public.lesson_save_draft(text, jsonb), public.lesson_submit_review(text), public.lesson_discard_draft(text), public.lesson_publish(text, text),
  public.lesson_restore(text, int), public.lesson_create(text, jsonb), public.lesson_set_visible(text[], boolean), public.lessons_import(jsonb) to authenticated;
