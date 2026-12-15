# Numo

App de finanzas personales para Argentina, publicada en https://numo.net.ar. Es una PWA en JavaScript
sin librerías (Vite solo arma el sitio). El back es Supabase, usado por su API REST directa desde
`src/sync/cloud.js`. También corre dentro de Claude como artifact (`npm run build:artifact`).

## Cómo trabajar acá

- **Idioma:** la interfaz, los textos, los comentarios del código, los commits y las respuestas van en
  castellano rioplatense (vos, tenés).
- **Sin librerías en la app.** No agregues dependencias para la lógica ni para la pantalla. Si pensás que
  hace falta una, frená y preguntá antes. Las herramientas de desarrollo (Vite, Biome, Vitest, Playwright)
  no cuentan.
- **Si un pedido choca con cómo está hecho el código, frená y preguntá** en vez de suponer.
- **Capas:** `src/core` (cálculos y formato de datos) y `src/sync` (cuenta y nube) no importan nada de
  `ui`, `views`, `forms` ni `app`. Avisan a la pantalla por `Store.ui` y `Sync.ui`, que se conectan en
  `src/main.js`. `tests/unit/layers.test.js` falla si se mezclan.
- **Datos guardados:** cambiar el formato exige migrarlo en `src/core/schema.js` con una prueba que use
  datos con el formato viejo. Preferí no cambiar claves ya guardadas (en el navegador o en Supabase): una
  app vieja abierta podría borrar lo que no reconoce.

## Antes de cada push

Todo tiene que pasar:

```sh
npx biome check .            # estilo y errores comunes (también formatea Markdown)
npx vitest run               # pruebas unitarias
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test --trace off   # navegador
scripts/test-sql.sh          # base de datos (necesita un PostgreSQL; ver la skill numo-supabase)
```

Cada PR suma pruebas unitarias para la lógica nueva y al menos una prueba de navegador del flujo
principal. El procedimiento completo de un PR (capturas, cuerpo, vista previa) está en la skill `numo-pr`.

## Publicar

- Netlify publica solo al mergear a `main`, y corre todas las pruebas antes (`netlify.toml`).
- **No mergees a `main` sin el ok explícito del dueño.** Cada merge a `main` es una publicación que
  gasta 15 de los 300 créditos mensuales de Netlify (se renuevan el 2 de cada mes). Las vistas previas
  de los PR son gratis.
- Juntá cambios para publicar menos veces. Un cambio que no toca la app (README, docs, este archivo,
  skills) se mergea con `[skip netlify]` en el mensaje del merge.
- Si cambia `supabase/schema.sql`, el dueño tiene que correrlo en Supabase **antes** del merge.

## Secretos y privacidad

- En el código van solo claves públicas (`public/config.js`: la de Supabase para navegadores y la site
  key de Turnstile).
- Nunca pidas, guardes ni escribas la secret key de Turnstile, la secret de Supabase ni la API key de
  Resend: van solo en el panel de Supabase.
- No pongas mails ni datos personales de nadie en el código, los commits ni los PR.

## Mapa rápido

| Dónde                                  | Qué                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `src/core`                             | Cuentas del mes, cuotas, dólar, inflación, división de gastos (`split.js`), formato (`schema.js`) |
| `src/sync`                             | Cuenta (`cloud.js`), sincronización, grupos compartidos, captcha, mudanza de dominio              |
| `src/forms`, `src/views`, `src/ui`     | Formularios, pantallas y piezas de pantalla                                                       |
| `src/app`                              | Arranque, navegación y acciones de los botones                                                    |
| `src/lib`                              | Fechas, HTML seguro, guardado local, Excel                                                        |
| `supabase/schema.sql`                  | Tablas, reglas de acceso (RLS) y funciones de la base                                             |
| `public/_headers`                      | Política de seguridad (CSP) y cabeceras                                                           |
| `tests/unit`, `tests/e2e`, `tests/sql` | Pruebas: Vitest, Playwright (con Supabase simulado en `helpers.js`) y SQL                         |
| `window.__numo`                        | En las pruebas de navegador, acceso a todos los módulos                                           |
