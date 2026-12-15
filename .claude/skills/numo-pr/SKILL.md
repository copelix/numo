---
name: numo-pr
description: Procedimiento para preparar, probar y abrir un pull request en Numo (copelix/numo), y para llevarlo hasta la publicación. Usala siempre que vayas a subir cambios, abrir un PR, sacar capturas de pantallas cambiadas, revisar la vista previa de Netlify o mergear a main.
---

# Pull requests de Numo

Seguí estos pasos en orden. Las reglas de fondo (idioma, sin librerías, créditos, secretos) están en
`CLAUDE.md`.

## 1. Rama

- Trabajá en una rama, nunca directo en `main`.
- Si la rama ya tuvo un PR mergeado, volvé a crearla desde `origin/main` antes de empezar.

## 2. Pruebas nuevas

- Lógica nueva → pruebas unitarias en `tests/unit/` (Vitest, entorno jsdom).
- Al menos una prueba de navegador del flujo principal en `tests/e2e/`:
  - `claude.spec.js` → la app dentro de Claude, sin cuenta.
  - `web.spec.js` → la web publicada, con cuentas y el Supabase simulado de `helpers.js` (`fakeSupabase`).
- Acceso a los módulos desde una prueba: `app(page, n => …)`, donde `n` es `window.__numo`.
  - Si la acción abre una ventana y devuelve una promesa, no la devuelvas: `app(page, n => { n.Actions["x"](); })`. Si no, la prueba espera a que la ventana se cierre.
- Cambió el formato de datos guardados → una prueba que use datos con el formato viejo.
- Cambió `supabase/schema.sql` → seguí también la skill `numo-supabase`.
- Una prueba que falla de a ratos es un error de la prueba, no "mala suerte". Buscá la causa.
  - Para confirmarla, repetila: `--repeat-each 20 --workers 4 -g "<nombre>"`.
  - Ejemplo real: al crear un grupo se abre solo "Agregar…" a los 50 ms; hay que esperarlo.

## 3. Todo en verde antes del push

```sh
npx biome check .
npx vitest run
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test --trace off
scripts/test-sql.sh   # si tocaste la base
```

## 4. Capturas (antes de abrir el PR)

Sacá capturas en tamaño celular, en tema claro y oscuro, de cada pantalla que cambió.

1. Escribí una spec temporal, `tests/e2e/zz-shots.spec.js`:
   - viewport 390×844, `deviceScaleFactor: 2`, `isMobile: true`, `hasTouch: true`;
   - guardá los PNG en el scratchpad, no en el repo.
2. Cambiá el tema así: `n.Store.commit(s => { s.settings.theme = "dark"; })`.
   - Si la prueba crea una cuenta, cambialo después de entrar: la sincronización puede pisarlo.
3. Antes de cada captura:
   - cerrá el aviso del logo con un timeout corto: `click({ timeout: 2000 }).catch(() => {})`;
   - borrá los toasts que tapen algo.
4. Mirá cada captura antes de mandarla: que el tema sea el correcto y que nada tape lo importante.
5. Mandá las capturas al dueño y **borrá la spec temporal** antes del commit.

## 5. Commit y PR

- Commits en castellano, que expliquen qué cambia para quien usa la app.
- GitHub se maneja solo con `gh api` (REST).
- Abrí el PR con `gh api repos/copelix/numo/pulls --input <json>`.
- Cuerpo del PR, con estas secciones:
  - qué cambió, por punto pedido;
  - decisiones tomadas y por qué (sobre todo si algo no se hizo como se pidió);
  - pruebas: cantidades y cuáles son nuevas;
  - qué hay que hacer antes del merge (por ejemplo, correr `schema.sql`);
  - cuántos créditos gasta publicarlo.
- Suscribite al PR para enterarte de la CI y los comentarios.

## 6. Vista previa y merge

- La vista previa queda en `https://deploy-preview-<n>--numo-finanzas.netlify.app`.
  - Su estado está en `gh api repos/copelix/numo/commits/<sha>/statuses` (contexto `netlify/numo-finanzas/deploy-preview`).
- Si la vista previa falla, la causa casi siempre es una prueba. Netlify corre todas: reproducila acá.
- **Mergeá solo con el ok explícito del dueño**, y solo si:
  - las pruebas (`test`, `sql`) están en verde;
  - la vista previa salió bien;
  - el head es el mismo que se probó.
- Squash: `gh api -X PUT repos/copelix/numo/pulls/<n>/merge -f merge_method=squash -f sha=<head>`.
- Cambio que no toca la app → `[skip netlify]` en el título del merge.
- La publicación a producción no informa su estado en GitHub. Después del merge, pedile al dueño que recargue numo.net.ar y confirme.
