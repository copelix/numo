-- Lo mínimo de Supabase para probar supabase/schema.sql en un PostgreSQL común:
-- los roles anon y authenticated, la tabla auth.users y auth.uid() (sale del token).
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text, is_anonymous boolean not null default false);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;

-- Ayudas para las pruebas
create or replace function public.test_as(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, false)
$$;
create or replace function public.test_check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FALLÓ: %', what; end if;
  raise notice 'ok: %', what;
end $$;
grant execute on function public.test_as(uuid), public.test_check(boolean, text) to anon, authenticated;
