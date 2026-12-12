-- =====================================================================
--  Cabin Crew Assessment: email the grader when she finishes a round
--
--  Uses Resend (resend.com), a free email service: 100 emails a day.
--  Sign up there with the SAME Gmail as your grader login. Without
--  your own domain, Resend only sends to the email you signed up with,
--  which is exactly what this needs.
--
--  1. Paste this whole file into SQL Editor → New query → Run.
--     It should say "Round emails are ready."  Safe to run again.
--  2. In Resend: API Keys → Create API key → copy it. Then in a NEW
--     query run this one line, with your key between the quotes:
--         select public.set_ping_key('re_your_key_here');
--     (The key is stored encrypted in Supabase's Vault. Never put it
--     in the website's files or send it to anyone.)
--  3. Check it works:  select public.send_test_ping();
--     An email should arrive within a minute (check Spam once).
--
--  To stop the emails:  select public.set_ping_key('');
-- =====================================================================

-- pg_net lets the database call a web address (here: Resend).
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
end $$;

-- Saves (or replaces, or with '' clears) the Resend key in the Vault.
create or replace function public.set_ping_key(p_key text)
returns text language plpgsql security definer set search_path = ''
as $$
declare sid uuid;
begin
  select s.id into sid from vault.secrets s where s.name = 'resend_api_key';
  if sid is null then
    perform vault.create_secret(coalesce(trim(p_key), ''), 'resend_api_key', 'Resend key for round emails');
  else
    perform vault.update_secret(sid, coalesce(trim(p_key), ''));
  end if;
  return case when coalesce(trim(p_key), '') = '' then 'Round emails are off.'
              else 'Key saved. Now run: select public.send_test_ping();' end;
end $$;

-- Sends one email to every grader. Returns how many emails were queued.
create or replace function public.send_ping(p_subject text, p_text text)
returns int language plpgsql security definer set search_path = ''
as $$
declare
  k text;
  g record;
  n int := 0;
begin
  select d.decrypted_secret into k from vault.decrypted_secrets d where d.name = 'resend_api_key';
  if coalesce(k, '') = '' then return 0; end if;
  for g in
    select u.email from public.profiles p join auth.users u on u.id = p.id
     where p.role = 'grader' and u.email is not null
  loop
    perform net.http_post(
      url := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json'),
      body := jsonb_build_object(
        'from', 'Cabin Crew Assessment <onboarding@resend.dev>',
        'to', jsonb_build_array(g.email),
        'subject', p_subject,
        'text', p_text));
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.send_test_ping()
returns text language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  n := public.send_ping('Test: round emails are working',
    'This is a test from the Cabin Crew Assessment site. You''ll get an email like this each time she finishes a round.'
    || E'\n\nGrader page: https://ritika-assestment.vercel.app/grader.html');
  if n = 0 then
    return 'Nothing sent: save your Resend key first with select public.set_ping_key(''re_...'');';
  end if;
  return 'Sent to ' || n || ' grader(s). Check your inbox (and Spam) in a minute.';
end $$;

-- Runs when a round is marked finished. Never stops the round from
-- finishing: if anything goes wrong here, no email, nothing else.
create or replace function public.ping_round_finished()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  who text;
  total int; vids int; missing int; mcq int; mcq_right int; away int;
  body text;
begin
  begin
    select coalesce(nullif(p.display_name, ''), 'The candidate') into who
      from public.profiles p where p.id = new.candidate_id;
    who := coalesce(who, 'The candidate');
    select count(*),
           count(*) filter (where coalesce(x.kind, 'video') <> 'mcq' and x.video_path is not null),
           count(*) filter (where coalesce(x.kind, 'video') <> 'mcq' and (x.upload_failed or x.video_path is null)),
           count(*) filter (where x.kind = 'mcq'),
           count(*) filter (where x.kind = 'mcq' and x.is_correct),
           count(*) filter (where coalesce(x.away_count, 0) > 0)
      into total, vids, missing, mcq, mcq_right, away
      from public.answers x where x.attempt_id = new.id;

    body := who || ' finished round ' || coalesce(new.round::text, '?') || ' at '
      || to_char(new.finished_at at time zone 'Asia/Kolkata', 'HH12:MI AM, DD Mon') || ' (India time).'
      || E'\n\n' || total || ' answer' || case when total = 1 then '' else 's' end || ':'
      || case when vids + missing > 0 then E'\n- Video answers sent: ' || vids else '' end
      || case when missing > 0 then E'\n- Videos that didn''t arrive: ' || missing else '' end
      || case when mcq > 0 then E'\n- Multiple choice: ' || mcq_right || ' of ' || mcq || ' right' else '' end
      || case when away > 0 then E'\n- She left the site during ' || away || ' answer' || case when away = 1 then '' else 's' end else '' end
      || E'\n\nWatch and score them: https://ritika-assestment.vercel.app/grader.html';

    perform public.send_ping(who || ' finished round ' || coalesce(new.round::text, '?'), body);
  exception when others then
    raise warning 'Round email not sent: %', sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists ping_round_finished on public.attempts;
create trigger ping_round_finished
  after update of finished_at on public.attempts
  for each row
  when (old.finished_at is null and new.finished_at is not null)
  execute function public.ping_round_finished();

-- None of these can be called from the website.
revoke all on function public.set_ping_key(text), public.send_ping(text, text),
  public.send_test_ping(), public.ping_round_finished()
  from public, anon, authenticated;

select 'Round emails are ready. Next: save your Resend key (step 2 at the top).' as result;
