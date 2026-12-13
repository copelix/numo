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
-- Los grupos compartidos que era dueño pasan a otro miembro: primero a alguien con mail,
-- y entre ellos al que se sumó antes. Si no queda nadie más en el grupo, el grupo se borra.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g uuid;
  heir uuid;
begin
  if auth.uid() is null then
    raise exception 'Sin sesión';
  end if;
  if to_regclass('public.numo_groups') is not null then
    for g in select id from public.numo_groups where owner = auth.uid() loop
      select m.user_id into heir
        from public.numo_group_members m join auth.users u on u.id = m.user_id
        where m.group_id = g and m.user_id <> auth.uid()
        order by coalesce(u.is_anonymous, false), m.joined_at, m.member_id
        limit 1;
      if heir is not null then
        update public.numo_groups set owner = heir, updated_at = now() where id = g;
        update public.numo_group_members set role = 'owner' where group_id = g and user_id = heir;
      end if;
    end loop;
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

-- ---------------------------------------------------------------------
-- Links para sumarse a un grupo (Fase 5, parte B)
-- El link lleva un token al azar; acá se guarda solo su hash (sha256), así ni quien lea
-- la base puede armar un link que funcione. Vence a los 7 días, sirve como mucho para
-- tantas personas como miembros tenga el grupo y el dueño lo puede cancelar. Hay un solo
-- link activo por grupo: generar uno nuevo cancela el anterior.
-- ---------------------------------------------------------------------
create table if not exists public.numo_group_invites (
  token_hash text        primary key,
  group_id   uuid        not null references public.numo_groups (id) on delete cascade,
  created_by uuid        references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  max_uses   integer     not null check (max_uses between 1 and 50),
  uses       integer     not null default 0,
  revoked    boolean     not null default false
);
alter table public.numo_group_invites enable row level security;
drop policy if exists "links: los ve el dueño del grupo" on public.numo_group_invites;
create policy "links: los ve el dueño del grupo" on public.numo_group_invites
  for select to authenticated using (public.numo_is_owner(group_id));
revoke all on public.numo_group_invites from anon;
grant select on public.numo_group_invites to authenticated;
-- Se crean, se cancelan y se usan solo con las funciones de abajo.

create or replace function public.numo_token_hash(token text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(token, 'UTF8')), 'hex');
$$;

-- El dueño genera el link del grupo (y cancela el anterior). Devuelve el token: es la única vez que se ve.
create or replace function public.numo_create_invite(g uuid)
returns table (token text, expires_at timestamptz, max_uses integer)
language plpgsql security definer set search_path = '' as $$
declare
  t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  n integer;
begin
  if not public.numo_is_owner(g) then raise exception 'not_owner'; end if;
  select greatest(1, least(50, jsonb_array_length(coalesce(x.data->'members', '[]'::jsonb))))
    into n from public.numo_groups x where x.id = g;
  update public.numo_group_invites i set revoked = true where i.group_id = g and not i.revoked;
  insert into public.numo_group_invites (token_hash, group_id, created_by, expires_at, max_uses)
    values (public.numo_token_hash(t), g, auth.uid(), now() + interval '7 days', n);
  return query select t, now() + interval '7 days', n;
end;
$$;

-- El dueño cancela el link activo del grupo.
create or replace function public.numo_revoke_invites(g uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.numo_is_owner(g) then raise exception 'not_owner'; end if;
  update public.numo_group_invites i set revoked = true where i.group_id = g and not i.revoked;
end;
$$;

-- Busca un link y dice por qué no sirve, si no sirve.
create or replace function public.numo_valid_invite(token text)
returns public.numo_group_invites language plpgsql stable security definer set search_path = '' as $$
declare
  i public.numo_group_invites;
begin
  select * into i from public.numo_group_invites where token_hash = public.numo_token_hash(token);
  if not found or i.revoked then raise exception 'invite_invalid'; end if;
  if i.expires_at < now() then raise exception 'invite_expired'; end if;
  if i.uses >= i.max_uses then raise exception 'invite_used_up'; end if;
  return i;
end;
$$;

-- Antes de sumarse: el nombre del grupo y sus miembros, con cuáles ya tienen cuenta (para "¿Quién sos?").
create or replace function public.numo_preview_invite(token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  i public.numo_group_invites;
  g public.numo_groups;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  i := public.numo_valid_invite(token);
  select * into g from public.numo_groups where id = i.group_id;
  return jsonb_build_object(
    'group_id', g.id,
    'name', g.data->>'name',
    'already', exists (select 1 from public.numo_group_members m where m.group_id = g.id and m.user_id = auth.uid()),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e->>'id',
        'name', e->>'name',
        'taken', exists (select 1 from public.numo_group_members m where m.group_id = g.id and m.member_id = e->>'id')))
      from jsonb_array_elements(g.data->'members') e), '[]'::jsonb));
end;
$$;

-- Sumarse con el link: como uno de los miembros que todavía no tiene cuenta, o como alguien nuevo.
create or replace function public.numo_join_group(token text, member text default null, name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i public.numo_group_invites;
  g public.numo_groups;
  slot text := member;
  next_id integer;
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  i := public.numo_valid_invite(token);
  perform 1 from public.numo_group_invites where token_hash = i.token_hash for update;
  if exists (select 1 from public.numo_group_members m where m.group_id = i.group_id and m.user_id = auth.uid()) then
    return i.group_id; -- ya estaba: no gasta un uso
  end if;
  select * into g from public.numo_groups where id = i.group_id for update;
  if slot is not null then
    if not exists (select 1 from jsonb_array_elements(g.data->'members') e where e->>'id' = slot) then
      raise exception 'member_unknown';
    end if;
    if exists (select 1 from public.numo_group_members m where m.group_id = g.id and m.member_id = slot) then
      raise exception 'member_taken';
    end if;
  else
    name := btrim(coalesce(name, ''));
    if length(name) not between 1 and 30 then raise exception 'name_invalid'; end if;
    if jsonb_array_length(g.data->'members') >= 20 then raise exception 'group_full'; end if;
    select coalesce(max(nullif(regexp_replace(e->>'id', '\D', '', 'g'), '')::integer), 0) + 1 into next_id
      from jsonb_array_elements(g.data->'members') e;
    slot := 'm' || next_id;
    update public.numo_groups
      set data = jsonb_set(data, '{members}', (data->'members') || jsonb_build_array(jsonb_build_object('id', slot, 'name', name))),
          updated_at = now()
      where id = g.id;
  end if;
  insert into public.numo_group_members (group_id, user_id, member_id, role) values (g.id, auth.uid(), slot, 'guest');
  update public.numo_group_invites set uses = uses + 1 where token_hash = i.token_hash;
  return g.id;
end;
$$;

-- Cada miembro carga sus propios datos para que le paguen (alias de Mercado Pago, Venmo, Zelle).
create or replace function public.numo_set_my_pay(g uuid, pay jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  mine text;
  clean jsonb := jsonb_strip_nulls(jsonb_build_object(
    'mp', nullif(left(btrim(coalesce(pay->>'mp', '')), 60), ''),
    'venmo', nullif(left(btrim(coalesce(pay->>'venmo', '')), 60), ''),
    'zelle', nullif(left(btrim(coalesce(pay->>'zelle', '')), 60), '')));
begin
  select m.member_id into mine from public.numo_group_members m where m.group_id = g and m.user_id = auth.uid();
  if mine is null then raise exception 'not_member'; end if;
  update public.numo_groups
    set data = jsonb_set(data, '{members}', (
      select jsonb_agg(case when e->>'id' = mine
        then (e - 'pay') || case when clean = '{}'::jsonb then '{}'::jsonb else jsonb_build_object('pay', clean) end
        else e end order by n)
      from jsonb_array_elements(data->'members') with ordinality as x(e, n))),
        updated_at = now()
    where id = g;
end;
$$;

revoke execute on function public.numo_token_hash(text) from public, anon;
revoke execute on function public.numo_valid_invite(text) from public, anon, authenticated;
revoke execute on function public.numo_create_invite(uuid) from public, anon;
revoke execute on function public.numo_revoke_invites(uuid) from public, anon;
revoke execute on function public.numo_preview_invite(text) from public, anon;
revoke execute on function public.numo_join_group(text, text, text) from public, anon;
revoke execute on function public.numo_set_my_pay(uuid, jsonb) from public, anon;
grant execute on function public.numo_create_invite(uuid) to authenticated;
grant execute on function public.numo_revoke_invites(uuid) to authenticated;
grant execute on function public.numo_preview_invite(text) to authenticated;
grant execute on function public.numo_join_group(text, text, text) to authenticated;
grant execute on function public.numo_set_my_pay(uuid, jsonb) to authenticated;
