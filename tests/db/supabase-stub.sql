-- A tiny stand-in for the parts of Supabase the setup scripts use, so the
-- scripts and their security rules can be tested on plain PostgreSQL.
-- (Testing only. Never run this on the real Supabase project.)
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;

create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique,
  encrypted_password text, updated_at timestamptz);
create schema extensions;
create extension pgcrypto with schema extensions;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

create schema storage;
create table storage.buckets (
  id text primary key, name text, public boolean,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text, owner uuid default auth.uid(),
  unique (bucket_id, name));
create function storage.foldername(name text) returns text[] language plpgsql
as $$ declare _parts text[]; begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts, 1) - 1];
end $$;
alter table storage.objects enable row level security;

grant usage on schema public, auth, storage to anon, authenticated;
grant execute on function auth.uid(), storage.foldername(text) to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;
-- Supabase's defaults: new tables and functions in public are granted to everyone.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
