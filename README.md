# Numo

Una app web para ordenar tu plata: ingresos, gastos, suscripciones, cuotas, próximos pagos e informes. Pensada para Argentina, con dólar tarjeta, inflación del INDEC y gastos compartidos entre amigos.

**Probala:** https://numo.net.ar

<p>
  <img src="docs/inicio-dark.png" width="200" alt="Inicio, tema oscuro">
  <img src="docs/inicio-light.png" width="200" alt="Inicio, tema claro">
  <img src="docs/cuotas-dark.png" width="200" alt="Cuotas">
  <img src="docs/compartidos-light.png" width="200" alt="Gastos compartidos">
</p>

## Qué hace

- **Movimientos:** ingresos y gastos por categoría, con búsqueda y filtros.
- **Suscripciones y próximos pagos:** calendario de lo que se viene, cuánto queda del mes y avisos en el calendario del celular (Apple en iPhone, Google en Android).
- **Cuotas:** cargás una compra en 3, 6 o 12 cuotas y cada mes aparece sola.
- **Dólar tarjeta:** los gastos en dólares suman el recargo (30% por defecto, editable).
- **Inflación:** compara tus gastos con el IPC del INDEC para ver si gastás más en términos reales. Los datos se bajan solos apenas el INDEC los publica.
- **Ingresos fijos con aumentos:** programás desde qué cobro te aumentan (monto, porcentaje o según la inflación) y los meses siguientes se cargan con el monto nuevo.
- **Gastos compartidos:** quién pagó qué en un viaje o una salida y quién le transfiere a quién, en varias monedas y dividiendo en partes iguales, por montos o por porcentajes. El resumen sale listo para mandar, con el link a la app.
- **Grupos en la nube:** invitás con un link; cada uno ve el grupo y carga lo suyo desde su celular (hace falta una cuenta).
- **Informes:** gráficos por categoría y por mes, presupuesto y comparación con el mes anterior.
- **Exportar a Excel:** elegís el período y qué incluir, y bajás un .xlsx con un resumen por mes y una hoja para gastos, ingresos, suscripciones y cuotas. Aparte, una copia de seguridad completa en JSON para recuperar todo.
- **Importar desde Excel:** traés tu planilla (.xlsx o CSV, con tus propias columnas y varias hojas), elegís qué es cada columna y ves el resumen antes de confirmar. No repite lo que ya cargaste.
- **Tema claro, oscuro o el del sistema.**
- **Funciona sin internet** (PWA instalable) y, si creás una cuenta, se sincroniza entre dispositivos.
- **Cuenta con mail y contraseña:** si te la olvidás, la recuperás con un link por mail. Crear cuenta, entrar y recuperar la contraseña pasan por la verificación anti-robots de Cloudflare.

## Stack

| Parte            | Qué se usa                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| Interfaz         | JavaScript con módulos ES, sin framework; HTML escapado por defecto                                        |
| Estilos          | CSS con tokens de diseño (`src/styles/tokens.css`) para los dos temas                                      |
| Build            | [Vite](https://vite.dev)                                                                                   |
| Datos en la nube | [Supabase](https://supabase.com): Auth + Postgres con Row Level Security                                   |
| Mails            | [Resend](https://resend.com) como SMTP de Supabase, desde `no-responder@numo.net.ar`                       |
| Anti-robots      | [Cloudflare Turnstile](https://www.cloudflare.com/products/turnstile/) al crear cuenta, entrar y recuperar |
| Hosting          | [Netlify](https://www.netlify.com), con el dominio `numo.net.ar`                                           |
| Pruebas          | [Vitest](https://vitest.dev) (unitarias) y [Playwright](https://playwright.dev) (de punta a punta)         |
| Calidad          | [Biome](https://biomejs.dev) (linter y formato)                                                            |
| CI               | GitHub Actions                                                                                             |

## Estructura

```
src/
  lib/      utilidades, fechas, almacenamiento, HTML seguro
  core/     lógica de negocio: plata, validación, cuotas, inflación, gastos compartidos
  sync/     guardado local, nube (Supabase) y copias de seguridad
  ui/       componentes, gráficos, calendario, tema, gestos
  views/    una pantalla por archivo (inicio, movimientos, informes…)
  forms/    formularios de carga
  app/      estado, rutas y eventos
  styles/   tokens.css + estilos por capa
public/     manifest, íconos, cabeceras de seguridad (_headers), config.js
tests/
  unit/     lógica pura (finanzas, fechas, validación…)
  e2e/      la app real en un navegador, con Supabase simulado
supabase/   SQL de las tablas, las políticas, los grupos compartidos y la función de borrar cuenta
scripts/    build de la versión de un solo archivo, service worker y servidor local
```

## Cómo correrla

Necesitás Node 24 o más nuevo (está en `.nvmrc`).

```bash
npm install
npm run dev          # servidor de desarrollo
npm test             # pruebas unitarias
npm run test:e2e     # pruebas en el navegador (arma la app y la sirve sola)
npm run build        # versión web en dist/
npm run build:artifact   # versión de un solo archivo en dist-artifact/
npm run lint         # revisa estilo y errores comunes
npm run format       # ordena el formato de todo el código
npm run check        # todo lo anterior junto (lo mismo que corre Netlify antes de publicar)
```

Para las pruebas de punta a punta, la primera vez: `npx playwright install chromium`. Si ya tenés un Chromium instalado, podés usarlo con `PW_CHROMIUM_PATH=/ruta/al/chrome`.

## Publicación

Netlify está conectado a este repositorio: en cada push a `main` corre `npm run check` (linter y todas las pruebas) y, solo si pasa, arma y publica `dist/` en https://numo.net.ar. GitHub Actions corre lo mismo en cada cambio y en cada pull request, y cada pull request tiene su vista previa en Netlify.

Cada publicación gasta créditos del plan de Netlify (15 por publicación; las vistas previas no gastan), así que conviene juntar cambios en un solo merge. Un cambio que no toca la app (por ejemplo, solo este README) se puede mergear con `[skip netlify]` en el mensaje del commit para que no se publique.

La dirección vieja, `numo-finanzas.netlify.app`, sigue andando y muestra un aviso para mudarse a `numo.net.ar` llevándose los datos. Cuando ya no la use nadie, se puede redirigir con una regla 301 en `netlify.toml`; antes no, porque el aviso necesita que la app cargue ahí.

Cuando `supabase/schema.sql` cambia, hay que correrlo de nuevo en Supabase (SQL Editor → pegar entero → Run) antes de publicar: está escrito para poder correrse varias veces sin romper nada.

La conexión con Supabase y la site key de Turnstile viven en `public/config.js`: las dos son públicas y están pensadas para ir en el navegador. Las claves secretas (de Supabase, de Turnstile y de Resend) nunca entran al repo: se cargan en los paneles de Supabase.

En Supabase, además:

- **URL Configuration:** Site URL `https://numo.net.ar`; Redirect URLs `https://numo.net.ar/**` y `https://numo-finanzas.netlify.app/**` (las usa el link para recuperar la contraseña).
- **SMTP:** Resend (`smtp.resend.com`, puerto 465, usuario `resend`). Si un mail falla con "535 Authentication credentials invalid", hay que crear otra API key en Resend y pegarla entera.
- **Attack Protection:** Captcha con Turnstile. Si se cambia algo de la verificación en el código, primero se publica y después se toca esto; al revés, nadie podría entrar.

## Seguridad

- **Cada usuario ve solo lo suyo:** la tabla `numo_docs` tiene Row Level Security; las políticas están en `supabase/schema.sql`.
- **Grupos compartidos:** solo los miembros ven un grupo; el dueño cambia sus datos y puede todo, y cada invitado edita solo lo que cargó. Las reglas se prueban en un PostgreSQL de verdad con `npm run test:sql` (también en GitHub Actions).
- **Política de contenido estricta** (`public/_headers`): solo scripts propios y los de la verificación de Cloudflare, conexiones solo a Supabase y a las fuentes de datos (dólar, inflación), el único iframe permitido es el de Cloudflare, y nadie puede meter la app en un iframe. HSTS.
- **Anti-robots:** crear cuenta, entrar y pedir el mail de recuperación exigen un token de Cloudflare Turnstile que Supabase verifica; cada token sirve una vez.
- **Todo el texto que carga el usuario se escapa** antes de mostrarse, y los datos se validan al leerlos.
- **Borrar la cuenta** elimina los datos y el usuario desde la propia app. Los grupos compartidos de esa cuenta pasan a otro miembro (primero a alguien con mail, y entre ellos al que se sumó antes); si no queda nadie, se borran.

## Créditos

Hecha por **Mateo Copello**, con Claude como copiloto.
