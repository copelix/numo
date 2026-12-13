-- Reglas de acceso de los grupos compartidos (supabase/schema.sql).
-- Se corre con scripts/test-sql.sh: si algo no da lo esperado, corta con "FALLÓ".
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'duenio@x'),
  ('00000000-0000-0000-0000-00000000000b', 'ana@x'),
  ('00000000-0000-0000-0000-00000000000c', 'extrano@x');

set role authenticated;
select test_as('00000000-0000-0000-0000-00000000000a');
select public.numo_share_group('11111111-1111-1111-1111-111111111111', '{"name":"Viaje"}', 'm1',
  '[{"id":"i1","kind":"item","data":{"amount":100}},{"id":"p1","kind":"payment","data":{"amount":5}}]');
select test_check((select count(*) from public.numo_group_entries) = 2, 'el dueño comparte y ve sus movimientos');
select test_check((select role from public.numo_group_members) = 'owner', 'quien comparte queda como dueño');

-- Ana entra como invitada (en la parte B lo hace con el link; acá directo)
reset role;
insert into public.numo_group_members values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-00000000000b', 'm2', 'guest', now());
set role authenticated;
select test_as('00000000-0000-0000-0000-00000000000b');
select test_check((select count(*) from public.numo_groups) = 1, 'la invitada ve el grupo');
select test_check((select count(*) from public.numo_group_entries) = 2, 'la invitada ve los movimientos');
insert into public.numo_group_entries (group_id, id, kind, created_by, data)
  values ('11111111-1111-1111-1111-111111111111', 'i2', 'item', '00000000-0000-0000-0000-00000000000b', '{"amount":7}');
select test_check(exists (select 1 from public.numo_group_entries where id = 'i2'), 'la invitada carga lo suyo');
do $$ begin
  insert into public.numo_group_entries (group_id, id, kind, created_by, data)
    values ('11111111-1111-1111-1111-111111111111', 'i3', 'item', '00000000-0000-0000-0000-00000000000a', '{}');
  raise exception 'FALLÓ: la invitada cargó a nombre de otro';
exception when insufficient_privilege then raise notice 'ok: no carga a nombre de otro';
end $$;
update public.numo_group_entries set data = '{"amount":0}' where id = 'i1';
delete from public.numo_group_entries where id = 'p1';
select test_check((select data->>'amount' from public.numo_group_entries where id = 'i1') = '100', 'no cambia lo del dueño');
select test_check(exists (select 1 from public.numo_group_entries where id = 'p1'), 'no borra lo del dueño');
update public.numo_group_entries set data = '{"amount":8}' where id = 'i2';
select test_check((select data->>'amount' from public.numo_group_entries where id = 'i2') = '8', 'cambia lo suyo');
do $$ begin
  update public.numo_group_entries set created_by = '00000000-0000-0000-0000-00000000000a' where id = 'i2';
  raise exception 'FALLÓ: la invitada le pasó la autoría a otro';
exception when insufficient_privilege then raise notice 'ok: no le pasa la autoría a otro';
end $$;
update public.numo_groups set data = '{"name":"Hackeado"}';
delete from public.numo_groups;
delete from public.numo_group_members where role = 'owner';
select test_check((select data->>'name' from public.numo_groups) = 'Viaje', 'no cambia ni borra el grupo');
select test_check((select count(*) from public.numo_group_members where role = 'owner') = 1, 'no saca al dueño');

select test_as('00000000-0000-0000-0000-00000000000c');
select test_check((select count(*) from public.numo_groups) = 0, 'un extraño no ve grupos');
select test_check((select count(*) from public.numo_group_entries) = 0, 'un extraño no ve movimientos');
select test_check((select count(*) from public.numo_group_members) = 0, 'un extraño no ve miembros');
do $$ begin
  insert into public.numo_group_entries (group_id, id, kind, created_by, data)
    values ('11111111-1111-1111-1111-111111111111', 'x', 'item', '00000000-0000-0000-0000-00000000000c', '{}');
  raise exception 'FALLÓ: un extraño cargó en un grupo ajeno';
exception when insufficient_privilege then raise notice 'ok: un extraño no carga';
end $$;

select test_as('00000000-0000-0000-0000-00000000000a');
delete from public.numo_group_entries where id = 'i2';
select test_check(not exists (select 1 from public.numo_group_entries where id = 'i2'), 'el dueño borra lo de cualquiera');
delete from public.numo_group_members where member_id = 'm2';
select test_check((select count(*) from public.numo_group_members) = 1, 'el dueño saca a una invitada');

reset role;
set role anon;
do $$ begin
  perform count(*) from public.numo_groups;
  raise exception 'FALLÓ: sin sesión se ven grupos';
exception when insufficient_privilege then raise notice 'ok: sin sesión no hay acceso';
end $$;
reset role;
