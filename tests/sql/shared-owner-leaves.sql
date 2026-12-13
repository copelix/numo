-- Si el dueño borra su cuenta, el grupo pasa a otro miembro (supabase/schema.sql, delete_my_account).
\set ON_ERROR_STOP 1
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000001a1', 'duenio3@x', false),
  ('00000000-0000-0000-0000-0000000001b1', null, true),        -- entró primero, sin mail
  ('00000000-0000-0000-0000-0000000001c1', 'lucia@x', false),  -- entró después, con mail
  ('00000000-0000-0000-0000-0000000001d1', 'solo@x', false);

-- Un grupo con dos invitados y otro grupo donde el dueño está solo
insert into public.numo_groups (id, owner, data) values
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-0000000001a1', '{"name":"Viaje"}'),
  ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-0000000001a1', '{"name":"Solo yo"}'),
  ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-0000000001d1', '{"name":"Ajeno"}');
insert into public.numo_group_members (group_id, user_id, member_id, role, joined_at) values
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-0000000001a1', 'm1', 'owner', now() - interval '3 days'),
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-0000000001b1', 'm2', 'guest', now() - interval '2 days'),
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-0000000001c1', 'm3', 'guest', now() - interval '1 day'),
  ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-0000000001a1', 'm1', 'owner', now()),
  ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-0000000001d1', 'm1', 'owner', now()),
  ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-0000000001a1', 'm2', 'guest', now());
insert into public.numo_group_entries (group_id, id, kind, created_by, data) values
  ('44444444-4444-4444-4444-444444444444', 'i1', 'item', '00000000-0000-0000-0000-0000000001a1', '{"amount":100}'),
  ('66666666-6666-6666-6666-666666666666', 'i1', 'item', '00000000-0000-0000-0000-0000000001a1', '{"amount":50}');

set role authenticated;
select test_as('00000000-0000-0000-0000-0000000001a1');
select public.delete_my_account();
reset role;

select test_check((select owner from public.numo_groups where id = '44444444-4444-4444-4444-444444444444')
  = '00000000-0000-0000-0000-0000000001c1', 'el grupo pasa primero a alguien con mail');
select test_check((select role from public.numo_group_members where group_id = '44444444-4444-4444-4444-444444444444'
  and user_id = '00000000-0000-0000-0000-0000000001c1') = 'owner', 'el nuevo dueño queda con rol de dueño');
select test_check((select count(*) from public.numo_group_members where group_id = '44444444-4444-4444-4444-444444444444') = 2,
  'los otros miembros siguen en el grupo');
select test_check((select data->>'amount' from public.numo_group_entries where group_id = '44444444-4444-4444-4444-444444444444'
  and id = 'i1') = '100', 'los gastos que cargó el dueño quedan en el grupo');
select test_check(not exists (select from public.numo_groups where id = '55555555-5555-5555-5555-555555555555'),
  'si no queda nadie, el grupo se borra');
select test_check((select owner from public.numo_groups where id = '66666666-6666-6666-6666-666666666666')
  = '00000000-0000-0000-0000-0000000001d1', 'en los grupos de otros solo sale como invitado');
select test_check((select count(*) from public.numo_group_members where group_id = '66666666-6666-6666-6666-666666666666') = 1,
  'y ya no figura como miembro');

-- Sin nadie con mail, pasa al invitado que se sumó antes
insert into public.numo_groups (id, owner, data) values
  ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-0000000001c1', '{"name":"Cena"}');
insert into public.numo_group_members (group_id, user_id, member_id, role) values
  ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-0000000001c1', 'm1', 'owner'),
  ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-0000000001b1', 'm2', 'guest');
set role authenticated;
select test_as('00000000-0000-0000-0000-0000000001c1');
select public.delete_my_account();
reset role;
select test_check((select owner from public.numo_groups where id = '77777777-7777-7777-7777-777777777777')
  = '00000000-0000-0000-0000-0000000001b1', 'sin nadie con mail, pasa a un invitado sin mail');
select test_check((select owner from public.numo_groups where id = '44444444-4444-4444-4444-444444444444')
  = '00000000-0000-0000-0000-0000000001b1', 'y si el nuevo dueño también se va, pasa al siguiente');
