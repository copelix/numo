-- =====================================================================
-- Numo: base de datos para las cuentas (pegar entero en SQL Editor → Run)
-- Cada persona solo puede leer, escribir y borrar SUS filas.
-- =====================================================================

create table if not exists public.numo_docs (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  doc        text        not null check (doc ~ '^(core|exp-[0-9]{4}-[0-9]{2}|inc-[0-9]{4}-[0-9]{2})$'),
  data       jsonb       not null check (pg_column_size(data) < 1000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, doc)
);

-- Seguridad por fila: sin esto, la tabla quedaría abierta.
alter table public.numo_docs enable row level security;

drop policy if exists "numo: ver lo propio" on public.numo_docs;
drop policy if exists "numo: crear lo propio" on public.numo_docs;
drop policy if exists "numo: cambiar lo propio" on public.numo_docs;
drop policy if exists "numo: borrar lo propio" on public.numo_docs;

create policy "numo: ver lo propio" on public.numo_docs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "numo: crear lo propio" on public.numo_docs
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "numo: cambiar lo propio" on public.numo_docs
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "numo: borrar lo propio" on public.numo_docs
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Solo usuarios con sesión; los visitantes anónimos no tocan nada.
revoke all on public.numo_docs from anon;
grant select, insert, update, delete on public.numo_docs to authenticated;

-- "Borrar mi cuenta y mis datos": borra la cuenta de quien la llama (y sus filas, en cascada).
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sin sesión';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- La función interna de "RLS automática" de Supabase la usa solo el sistema: se cierra para la API.
-- (Solo existe si el proyecto se creó con "Enable automatic RLS".)
do $$ begin
  if exists (select 1 from pg_proc where proname = 'rls_auto_enable') then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

-- =====================================================================
-- Gastos compartidos entre cuentas (Fase 5)
-- Un grupo compartido vive en tres tablas:
--   numo_groups          los datos del grupo (nombre, moneda, miembros) y su dueño
--   numo_group_members   qué cuenta es qué miembro del grupo ("m3") y con qué rol
--   numo_group_entries   una fila por gasto o pago, con quién la cargó
-- Solo los miembros ven el grupo. El dueño cambia los datos del grupo y puede todo;
-- cada invitado edita y borra solo lo que cargó él.
-- =====================================================================

create table if not exists public.numo_groups (
  id         uuid        primary key,
  owner      uuid        not null references auth.users (id) on delete cascade,
  data       jsonb       not null check (pg_column_size(data) < 200000),
  updated_at timestamptz not null default now()
);

create table if not exists public.numo_group_members (
  group_id   uuid        not null references public.numo_groups (id) on delete cascade,
  user_id    uuid        not null references auth.users (id) on delete cascade,
  member_id  text        not null check (member_id ~ '^m[0-9]{1,3}$'),
  role       text        not null check (role in ('owner', 'guest')),
  joined_at  timestamptz not null default now(),
  primary key (group_id, user_id),
  unique (group_id, member_id)
);

create table if not exists public.numo_group_entries (
  group_id   uuid        not null references public.numo_groups (id) on delete cascade,
  id         text        not null check (length(id) between 1 and 60),
  kind       text        not null check (kind in ('item', 'payment')),
  created_by uuid        references auth.users (id) on delete set null,
  data       jsonb       not null check (pg_column_size(data) < 20000),
  updated_at timestamptz not null default now(),
  primary key (group_id, id)
);

create index if not exists numo_group_members_user on public.numo_group_members (user_id);

-- ¿Quien llama es miembro (o dueño) del grupo? Con "security definer" para que las reglas
-- de una tabla puedan mirar la otra sin dar vueltas entre sí.
create or replace function public.numo_is_member(g uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.numo_group_members m where m.group_id = g and m.user_id = (select auth.uid()));
$$;
create or replace function public.numo_is_owner(g uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.numo_groups x where x.id = g and x.owner = (select auth.uid()));
$$;
revoke execute on function public.numo_is_member(uuid) from public, anon;
revoke execute on function public.numo_is_owner(uuid) from public, anon;
grant execute on function public.numo_is_member(uuid) to authenticated;
grant execute on function public.numo_is_owner(uuid) to authenticated;

alter table public.numo_groups enable row level security;
alter table public.numo_group_members enable row level security;
alter table public.numo_group_entries enable row level security;

drop policy if exists "grupos: ver si sos miembro" on public.numo_groups;
drop policy if exists "grupos: cambiar si sos el dueño" on public.numo_groups;
drop policy if exists "grupos: borrar si sos el dueño" on public.numo_groups;
create policy "grupos: ver si sos miembro" on public.numo_groups
  for select to authenticated using (public.numo_is_member(id));
create policy "grupos: cambiar si sos el dueño" on public.numo_groups
  for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "grupos: borrar si sos el dueño" on public.numo_groups
  for delete to authenticated using (owner = (select auth.uid()));
-- Se crean con la función numo_share_group (grupo + dueño + gastos, todo junto).

drop policy if exists "miembros: ver los de tus grupos" on public.numo_group_members;
drop policy if exists "miembros: salir o que el dueño saque" on public.numo_group_members;
create policy "miembros: ver los de tus grupos" on public.numo_group_members
  for select to authenticated using (public.numo_is_member(group_id));
create policy "miembros: salir o que el dueño saque" on public.numo_group_members
  for delete to authenticated
  using (role <> 'owner' and (user_id = (select auth.uid()) or public.numo_is_owner(group_id)));
-- Se suman solo con las funciones (al compartir y al unirse con el link).

drop policy if exists "movimientos: ver los de tus grupos" on public.numo_group_entries;
drop policy if exists "movimientos: cargar en tus grupos" on public.numo_group_entries;
drop policy if exists "movimientos: cambiar lo tuyo o si sos el dueño" on public.numo_group_entries;
drop policy if exists "movimientos: borrar lo tuyo o si sos el dueño" on public.numo_group_entries;
create policy "movimientos: ver los de tus grupos" on public.numo_group_entries
  for select to authenticated using (public.numo_is_member(group_id));
create policy "movimientos: cargar en tus grupos" on public.numo_group_entries
  for insert to authenticated
  with check (public.numo_is_member(group_id) and created_by = (select auth.uid()));
create policy "movimientos: cambiar lo tuyo o si sos el dueño" on public.numo_group_entries
  for update to authenticated
  using (created_by = (select auth.uid()) or public.numo_is_owner(group_id))
  -- nadie puede pasarle a otro la autoría de lo suyo; el dueño sí cambia lo de cualquiera
  with check (created_by = (select auth.uid()) or public.numo_is_owner(group_id));
create policy "movimientos: borrar lo tuyo o si sos el dueño" on public.numo_group_entries
  for delete to authenticated
  using (created_by = (select auth.uid()) or public.numo_is_owner(group_id));

revoke all on public.numo_groups, public.numo_group_members, public.numo_group_entries from anon;
grant select, update, delete on public.numo_groups to authenticated;
grant select, delete on public.numo_group_members to authenticated;
grant select, insert, update, delete on public.numo_group_entries to authenticated;

-- "Compartir": pasa un grupo a las tablas compartidas. Quien llama queda como dueño y como
-- el miembro que elija (el que era "vos"). Los gastos y pagos quedan cargados a su nombre.
create or replace function public.numo_share_group(group_id uuid, data jsonb, me text, entries jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e jsonb;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  if me !~ '^m[0-9]{1,3}$' then raise exception 'Miembro inválido'; end if;
  if jsonb_typeof(entries) <> 'array' or jsonb_array_length(entries) > 5000 then raise exception 'Demasiados movimientos'; end if;
  insert into public.numo_groups (id, owner, data) values (group_id, auth.uid(), data);
  insert into public.numo_group_members (group_id, user_id, member_id, role) values (group_id, auth.uid(), me, 'owner');
  for e in select * from jsonb_array_elements(entries) loop
    insert into public.numo_group_entries (group_id, id, kind, created_by, data)
    values (group_id, e->>'id', e->>'kind', auth.uid(), e->'data');
  end loop;
end;
$$;
revoke execute on function public.numo_share_group(uuid, jsonb, text, jsonb) from public, anon;
grant execute on function public.numo_share_group(uuid, jsonb, text, jsonb) to authenticated;
