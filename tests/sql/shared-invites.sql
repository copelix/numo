-- Links para sumarse a un grupo (supabase/schema.sql, parte B).
\set ON_ERROR_STOP 1
insert into auth.users (id, email, is_anonymous) values
  ('00000000-0000-0000-0000-0000000000a1', 'duenio2@x', false),
  ('00000000-0000-0000-0000-0000000000b1', null, true),   -- invitada sin cuenta (anónima)
  ('00000000-0000-0000-0000-0000000000c1', null, true),
  ('00000000-0000-0000-0000-0000000000d1', null, true);

set role authenticated;
select test_as('00000000-0000-0000-0000-0000000000a1');
select public.numo_share_group('22222222-2222-2222-2222-222222222222',
  '{"name":"Asado","members":[{"id":"m1","name":"Mateo"},{"id":"m2","name":"Ana"}]}', 'm1', '[]');
select token as t1 from public.numo_create_invite('22222222-2222-2222-2222-222222222222') \gset
select set_config('test.t1', :'t1', false);
select test_check(length(:'t1') = 64, 'el link lleva un token largo al azar');
select test_check((select max_uses from public.numo_group_invites where not revoked) = 2, 'sirve para tantos como miembros');
select test_check((select expires_at > now() + interval '6 days 23 hours' from public.numo_group_invites where not revoked), 'vence a los 7 días');
select test_check((select count(*) from public.numo_group_invites where token_hash = :'t1') = 0, 'en la base no se guarda el token, solo su hash');

-- Alguien que no es dueño no puede generar links
select test_as('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  perform public.numo_create_invite('22222222-2222-2222-2222-222222222222');
  raise exception 'FALLÓ: un no dueño generó un link';
exception when raise_exception then
  if sqlerrm <> 'not_owner' then raise; end if;
  raise notice 'ok: solo el dueño genera links';
end $$;
select test_check((select count(*) from public.numo_group_invites) = 0, 'un no dueño no ve los links');

-- Ana mira el link y se suma como "Ana"
select test_check((public.numo_preview_invite(:'t1')->>'name') = 'Asado', 'el link muestra el grupo antes de sumarse');
select test_check((public.numo_preview_invite(:'t1')->'members'->0->>'taken')::boolean, 'marca qué miembros ya tienen cuenta');
select public.numo_join_group(:'t1', 'm2', null);
select test_check((select member_id from public.numo_group_members where user_id = '00000000-0000-0000-0000-0000000000b1') = 'm2', 'Ana queda unida a su miembro');
select public.numo_join_group(:'t1', 'm2', null);
select test_check((select count(*) from public.numo_group_members where user_id = '00000000-0000-0000-0000-0000000000b1') = 1, 'sumarse dos veces no duplica');

-- Otra persona no puede tomar un miembro que ya tiene cuenta, pero sí sumarse como alguien nuevo
select test_as('00000000-0000-0000-0000-0000000000c1');
do $$ begin
  perform public.numo_join_group(current_setting('test.t1'), 'm2', null);
  raise exception 'FALLÓ: tomó un miembro ocupado';
exception when raise_exception then
  if sqlerrm <> 'member_taken' then raise; end if;
  raise notice 'ok: no se toma un miembro que ya tiene cuenta';
end $$;
select public.numo_join_group(:'t1', null, '  Leo  ');
select test_check((select member_id from public.numo_group_members where user_id = '00000000-0000-0000-0000-0000000000c1') = 'm3', 'alguien nuevo se suma como un miembro nuevo');

-- El link ya se usó tantas veces como miembros tenía: no sirve más
select test_as('00000000-0000-0000-0000-0000000000d1');
do $$ begin
  perform public.numo_join_group(current_setting('test.t1'), null, 'Otro');
  raise exception 'FALLÓ: se usó un link agotado';
exception when raise_exception then
  if sqlerrm <> 'invite_used_up' then raise; end if;
  raise notice 'ok: un link agotado no sirve';
end $$;

-- El dueño ve el grupo con el miembro nuevo y genera otro link: el anterior queda cancelado
select test_as('00000000-0000-0000-0000-0000000000a1');
select test_check((select data->'members'->2->>'name' from public.numo_groups where id = '22222222-2222-2222-2222-222222222222') = 'Leo', 'el miembro nuevo queda en el grupo');
select token as t2 from public.numo_create_invite('22222222-2222-2222-2222-222222222222') \gset
select set_config('test.t2', :'t2', false);
select test_check((select count(*) from public.numo_group_invites where not revoked) = 1, 'hay un solo link activo');
do $$ begin
  perform public.numo_preview_invite(current_setting('test.t1'));
  raise exception 'FALLÓ: el link viejo sigue andando';
exception when raise_exception then
  if sqlerrm <> 'invite_invalid' then raise; end if;
  raise notice 'ok: generar uno nuevo cancela el anterior';
end $$;
select public.numo_revoke_invites('22222222-2222-2222-2222-222222222222');
do $$ begin
  perform public.numo_preview_invite(current_setting('test.t2'));
  raise exception 'FALLÓ: un link cancelado sigue andando';
exception when raise_exception then
  if sqlerrm <> 'invite_invalid' then raise; end if;
  raise notice 'ok: el dueño cancela el link';
end $$;

-- Un link vencido no sirve
select token as t3 from public.numo_create_invite('22222222-2222-2222-2222-222222222222') \gset
select set_config('test.t3', :'t3', false);
reset role;
update public.numo_group_invites set expires_at = now() - interval '1 minute' where not revoked;
set role authenticated;
select test_as('00000000-0000-0000-0000-0000000000d1');
do $$ begin
  perform public.numo_join_group(current_setting('test.t3'), null, 'Otro');
  raise exception 'FALLÓ: se usó un link vencido';
exception when raise_exception then
  if sqlerrm <> 'invite_expired' then raise; end if;
  raise notice 'ok: un link vencido no sirve';
end $$;

-- Cada uno carga sus datos para que le paguen, sin tocar los de los demás
select test_as('00000000-0000-0000-0000-0000000000b1');
select public.numo_set_my_pay('22222222-2222-2222-2222-222222222222', '{"mp":"  ana.mp  ","otro":"x"}');
select test_check((select data->'members'->1->'pay' from public.numo_groups where id = '22222222-2222-2222-2222-222222222222') = '{"mp":"ana.mp"}', 'Ana guarda su alias');
select test_check((select data->'members'->0 from public.numo_groups where id = '22222222-2222-2222-2222-222222222222') = '{"id":"m1","name":"Mateo"}', 'no toca los datos de otros');
-- Los tres campos (alias/CBU/CVU, PayPal o Venmo, mail o celular) usan las claves de siempre: mp, venmo y zelle
select public.numo_set_my_pay('22222222-2222-2222-2222-222222222222', '{"mp":"0000003100012345678901","venmo":"ana@paypal.com","zelle":"+54 9 11 5555-0000"}');
select test_check((select data->'members'->1->'pay' from public.numo_groups where id = '22222222-2222-2222-2222-222222222222') = '{"mp":"0000003100012345678901","venmo":"ana@paypal.com","zelle":"+54 9 11 5555-0000"}', 'Ana guarda los tres datos para cobrar');
select public.numo_set_my_pay('22222222-2222-2222-2222-222222222222', '{}');
select test_check((select data->'members'->1 ? 'pay' from public.numo_groups where id = '22222222-2222-2222-2222-222222222222') = false, 'vaciarlos los borra');

-- El dueño saca a Leo
select test_as('00000000-0000-0000-0000-0000000000a1');
delete from public.numo_group_members where member_id = 'm3' and group_id = '22222222-2222-2222-2222-222222222222';
select test_check((select count(*) from public.numo_group_members where group_id = '22222222-2222-2222-2222-222222222222') = 2, 'el dueño saca a alguien que entró');

-- Sin sesión no se puede ni mirar un link
reset role;
set role anon;
do $$ begin
  perform public.numo_preview_invite(current_setting('test.t3'));
  raise exception 'FALLÓ: sin sesión se miró un link';
exception when insufficient_privilege then raise notice 'ok: sin sesión no se mira un link';
end $$;
reset role;
