-- =====================================================================
--  Cabin Crew Assessment: body language ticks
--
--  Paste into SQL Editor → New query → Run. It should say
--  "Body language ticks are ready."  Safe to run again.
--
--  After this, the grader's scoring box has body language ticks for
--  each video answer (good posture, fidgeting, and so on). She sees
--  them with her feedback, and her weakest skill and most common
--  body language habit show as "Focus for your next round".
-- =====================================================================

alter table public.grades add column if not exists body text[] not null default '{}';

-- Only the listed ticks, each at most once.
create or replace function public.check_body()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.body is null
     or cardinality(new.body) > 8
     or exists (select 1 from unnest(new.body) b
                 where b is null or b not in ('posture', 'hands', 'camera', 'smile_natural',
                                              'fidget', 'look_away', 'slouch', 'touch_face'))
     or cardinality(new.body) <> (select count(distinct b) from unnest(new.body) b) then
    raise exception 'Body language ticks are not valid.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.check_body() from public, anon, authenticated;
drop trigger if exists grades_body_ok on public.grades;
create trigger grades_body_ok before insert or update of body on public.grades
  for each row execute function public.check_body();

select 'Body language ticks are ready.' as result;
