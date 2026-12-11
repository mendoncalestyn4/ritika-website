-- =====================================================================
--  Cabin Crew Assessment: change passwords from the grader page
--
--  Paste into SQL Editor → New query → Run. It should say
--  "Password changing is ready."  Safe to run again.
--
--  After this, only the grader can change passwords, for any account
--  on the site (their own or the candidate's), from the grader page:
--  the "Password" button at the top. They must type their own current
--  password to do it. The candidate gets no button: she asks the grader.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- The site's accounts (only people who have a role), for the grader page.
create or replace function public.site_logins()
returns table (email text, role text, display_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_grader() then
    raise exception 'Only the grader can see this';
  end if;
  return query
    select u.email::text, p.role, p.display_name
      from public.profiles p join auth.users u on u.id = p.id
     order by (p.id = auth.uid()) desc, p.role desc, u.email;
end $$;

-- Sets a new password for one of the site's accounts.
-- p_my_password is the grader's own current password, checked first.
create or replace function public.grader_set_password(p_email text, p_new_password text, p_my_password text)
returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  mine text;
  target uuid;
begin
  if not public.is_grader() then
    raise exception 'Only the grader can change passwords';
  end if;

  select u.encrypted_password into mine from auth.users u where u.id = auth.uid();
  if mine is null or coalesce(p_my_password, '') = ''
     or extensions.crypt(p_my_password, mine) <> mine then
    perform pg_sleep(1);
    raise exception 'Your current password is wrong';
  end if;

  if p_new_password is null or length(p_new_password) < 8 then
    raise exception 'The new password needs at least 8 characters';
  end if;
  if octet_length(p_new_password) > 72 then
    raise exception 'The new password is too long (72 characters at most)';
  end if;

  select p.id into target
    from public.profiles p join auth.users u on u.id = p.id
   where lower(u.email) = lower(trim(p_email));
  if target is null then
    raise exception 'That account is not on the site';
  end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
         updated_at = now()
   where id = target;

  return 'Password changed for ' || trim(p_email);
end $$;

revoke all on function public.site_logins(), public.grader_set_password(text, text, text)
  from public, anon, authenticated;
grant execute on function public.site_logins(), public.grader_set_password(text, text, text)
  to authenticated;

select 'Password changing is ready.' as result;
