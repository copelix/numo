---
name: numo-supabase
description: Cómo cambiar la base de datos de Numo (supabase/schema.sql) sin perder datos ni abrir agujeros de seguridad. Usala siempre que toques tablas, reglas de acceso (RLS), funciones de la base, grupos compartidos, cuentas o cualquier cosa que guarde en Supabase.
---

# Cambios en Supabase

La base de Numo es Supabase. La app la usa por REST directo, desde `src/sync/cloud.js` y `src/sync/shared-cloud.js`.

## Qué hay en `supabase/schema.sql`

- **Tablas:**
  - `numo_docs`: los datos de cada cuenta.
  - Grupos compartidos: `numo_groups`, `numo_group_members`, `numo_group_entries` y `numo_group_invites`.
- **Reglas de acceso por fila (RLS):** cada persona lee y escribe solo lo suyo. En un grupo, el dueño puede todo y cada invitado, solo lo que cargó.
- **Funciones `security definer`** para lo delicado: compartir, invitar, sumarse, `numo_set_my_pay`, sacar a alguien y `delete_my_account`.

## Reglas

1. **Tiene que poder correrse de nuevo sin pisar datos.** El dueño lo corre entero en el SQL Editor de Supabase. Usá:
   - `create table if not exists` y `add column if not exists`;
   - `create or replace function`;
   - `drop policy if exists` antes de `create policy`.
   - `scripts/test-sql.sh` lo corre dos veces seguidas, a propósito.
2. **Nada de borrar ni renombrar** columnas o claves de JSON con datos de la gente. Sumá lo nuevo y migrá con cuidado. Una app vieja todavía abierta sigue escribiendo el formato viejo.
3. **Toda tabla nueva lleva RLS activado** y sus políticas. Una función `security definer`:
   - valida quién la llama (`auth.uid()`);
   - fija `set search_path = ''`;
   - revoca `execute` a `public` y `anon`, y lo da solo a quien lo necesita.
4. **Validá en la base** largos, tipos y topes de lo que llega. La app puede ser modificada por quien la usa.
5. **El simulador también:** si la app empieza a usar una ruta o función nueva, sumala al Supabase simulado de `tests/e2e/helpers.js`, con las mismas reglas.
6. **Secretos:** nunca en el repo. Las claves secretas (Supabase, Turnstile, Resend) están solo en el panel de Supabase.

## Pruebas

Por cada regla o función nueva, sumá chequeos en `tests/sql/*.sql` con `test_as(<uuid>)` y `test_check(<condición>, '<qué>')`:

- lo permitido funciona;
- lo prohibido falla (otro usuario, otro grupo, `anon`);
- los límites se respetan.

Para correrlas acá:

```sh
service postgresql start
su postgres -c "cd $PWD && bash scripts/test-sql.sh"
```

En GitHub Actions corren solas (trabajo `sql`, PostgreSQL 16).

## Al publicar

- En el cuerpo del PR, avisá claro que hay que **correr el `schema.sql` nuevo en Supabase antes del merge**: si la app nueva sale antes, falla.
- Después del merge, pedile al dueño que pruebe en numo.net.ar el flujo que usa la base.
