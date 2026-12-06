-- Adds the learner's email to their profile so staff can recognise students in the admin screens. Safe to re-run.
-- Email is readable only by the learner and by staff (admin, teacher), through the existing profiles_read policy, and cannot be changed by clients.
alter table public.profiles add column if not exists email text;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), new.email)
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;

update public.profiles p set email = u.email from auth.users u where u.id = p.id and p.email is null;
