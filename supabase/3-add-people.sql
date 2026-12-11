-- =====================================================================
--  Cabin Crew Assessment: give each account its role (step 3 of 3)
--
--  First create the 3 accounts in Authentication → Users → Add user →
--  Create new user (tick "Auto Confirm User").
--
--  Then change the 3 emails and names below to the real ones,
--  paste into SQL Editor → New query → Run.
--  Each line should say "Done: ... is now a ...".
-- =====================================================================

select public.assign_role('CANDIDATE-EMAIL@example.com', 'candidate', 'Candidate name');
select public.assign_role('YOUR-EMAIL@example.com',      'grader',    'Your name');
select public.assign_role('RELATIVE-EMAIL@example.com',  'grader',    'Relative name');

-- Check: this should list exactly 3 people.
select u.email, p.role, p.display_name
  from public.profiles p join auth.users u on u.id = p.id
 order by p.role, u.email;
