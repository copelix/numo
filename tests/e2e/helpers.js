/* Ayudantes de las pruebas: la base de Claude y un Supabase simulados, sin salir a internet. */
import { expect } from "@playwright/test";

/** Ejecuta una función contra los módulos de la app (window.__numo) dentro de la página.
    Se manda como texto (y no con new Function) para no chocar con la política de seguridad de la página. */
export const app = (page, fn, arg) =>
  page.evaluate(`(${fn.toString()})(window.__numo, ${JSON.stringify(arg ?? null)})`);

/** Lo que devuelve DolarAPI en las pruebas. */
export const DOLAR = [
  { moneda: "USD", casa: "oficial", venta: 1570, fechaActualizacion: "2026-11-03T18:55:00.000Z" },
  { moneda: "USD", casa: "blue", venta: 1595, fechaActualizacion: "2026-11-04T11:55:00.000Z" },
  { moneda: "USD", casa: "bolsa", venta: 1581.1, fechaActualizacion: "2026-11-04T11:55:00.000Z" },
];

/** Lo que devuelve la serie oficial del IPC en las pruebas (variación mensual como fracción). */
export const IPC = {
  data: [
    ["2030-02-01", 0.031],
    ["2030-01-01", 0.025],
  ],
};

/** Corta las tipografías de Google (no hay internet en las pruebas) y junta los errores de la página. */
export async function watchErrors(page) {
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => {
    const t = m.text();
    if (/Content Security Policy|Refused to/.test(t)) errors.push(t);
    else if (m.type() === "error" && !/fonts\.g|ERR_|net::|status of 40\d/.test(t)) errors.push(t);
  });
  await page.context().route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  // Cotización del dólar simulada (DolarAPI): las pruebas no dependen de internet ni del precio del día.
  await page.context().route("https://dolarapi.com/**", r =>
    r.fulfill({
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(DOLAR),
    }),
  );
  // Inflación simulada: la serie oficial responde y el respaldo no se usa
  await page.context().route("https://apis.datos.gob.ar/**", r =>
    r.fulfill({
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(IPC),
    }),
  );
  // ArgentinaDatos: cotizaciones del dólar simuladas; la inflación de respaldo no se usa
  await page.context().route("https://api.argentinadatos.com/**", r => {
    const m = /cotizaciones\/dolares\/(\w+)\/(\d{4})\/(\d{2})\/(\d{2})$/.exec(r.request().url());
    if (!m) return r.abort();
    const venta = { bolsa: 1665.4, blue: 1680, oficial: 1655, tarjeta: 2151.5 }[m[1]];
    return r.fulfill({
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ casa: m[1], compra: venta - 10, venta, fecha: `${m[2]}-${m[3]}-${m[4]}` }),
    });
  });
  // Frankfurter (BCE): 1 USD = 0,92421 EUR
  await page.context().route("https://api.frankfurter.dev/**", r => {
    const symbol = new URL(r.request().url()).searchParams.get("symbols");
    return r.fulfill({
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ amount: 1, base: "USD", date: "2026-12-11", rates: { [symbol]: 0.92421 } }),
    });
  });
  return errors;
}

/** Base de datos de Claude ("db" y "user") compartida entre páginas, como dos dispositivos de la misma persona. */
export async function mockClaude(context, store, userId = "u_test") {
  await context.exposeFunction("__dbGet", path => store.get(path) ?? null);
  await context.exposeFunction("__dbSet", (path, value) => {
    store.set(path, value);
  });
  await context.exposeFunction("__dbDel", path => {
    store.delete(path);
  });
  await context.addInitScript(id => {
    window.claude = {
      use: async name => {
        if (name === "db")
          return {
            doc: path => ({
              async get() {
                const v = await window.__dbGet(path);
                return {
                  exists: v !== null,
                  data: () => (v === null ? undefined : JSON.parse(v)),
                  metadata: { hasPendingWrites: false },
                };
              },
              async set(d) {
                await window.__dbSet(path, JSON.stringify(d));
              },
              async delete() {
                await window.__dbDel(path);
              },
              onSnapshot() {
                return () => {};
              },
            }),
          };
        if (name === "user") return { id: async () => id };
        return null;
      },
    };
  }, userId);
}

const SUPABASE = "https://numo-e2e.supabase.co";

/** Supabase simulado: auth con mail y contraseña + tabla numo_docs donde cada usuario ve solo lo suyo. */
export function fakeSupabase({ expiresIn = 3600, captcha = false } = {}) {
  const db = {
    users: new Map(),
    tokens: new Map(),
    refresh: new Map(),
    rows: new Map(),
    refreshCount: 0,
    // Grupos compartidos (Fase 5), con las mismas reglas que supabase/schema.sql
    groups: new Map(), // id -> { id, owner, data }
    members: [], // { group_id, user_id, member_id, role, joined_at }
    entries: new Map(), // "grupo|id" -> { group_id, id, kind, created_by, data }
    invites: [], // { token, group_id, expires_at, max_uses, uses, revoked }
    anonymous: true, // ¿está activado el ingreso sin cuenta?
    recoveries: [], // mails de "olvidé mi contraseña"
    userUpdates: [], // cambios en la metadata de la cuenta (tu nombre)
    captcha, // ¿Supabase exige la verificación anti-robots (Turnstile)?
    captchaIssued: [], // tokens que dio el Turnstile simulado
    captchaUsed: [], // tokens que llegaron a Supabase (cada uno sirve una vez)
  };
  /** Como Supabase con Captcha activado: sin un token válido y sin usar, rechaza. */
  const captchaFails = body => {
    if (!db.captcha) return false;
    if (db.captcha === "rechazar") return true; // como cuando Cloudflare no valida el token
    const token = body?.gotrue_meta_security?.captcha_token;
    if (!token || !db.captchaIssued.includes(token) || db.captchaUsed.includes(token)) return true;
    db.captchaUsed.push(token);
    return false;
  };
  /** El link que manda Supabase en el mail de recuperación (lo que va después del #). */
  db.recoveryLink = email => {
    const s = session(db.users.get(email).id, email);
    return `#access_token=${s.access_token}&expires_at=${s.expires_at}&expires_in=${s.expires_in}&refresh_token=${s.refresh_token}&token_type=bearer&type=recovery`;
  };
  /** La metadata de la cuenta, como la devuelve Supabase: { name } si se guardó un nombre. */
  const metadata = id => ({ ...[...db.users.values()].find(u => u.id === id)?.metadata });
  const session = (id, email) => {
    const access = `at_${Math.random().toString(36).slice(2)}`;
    const refresh = `rt_${Math.random().toString(36).slice(2)}`;
    db.tokens.set(access, { id, exp: Date.now() + expiresIn * 1000 });
    db.refresh.set(refresh, id);
    return {
      access_token: access,
      refresh_token: refresh,
      expires_in: expiresIn,
      expires_at: Math.floor(Date.now() / 1000) + expiresIn,
      user: { id, email, user_metadata: metadata(id) },
    };
  };
  const reply = (route, status, body) =>
    route.fulfill({
      status,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: body === undefined ? "" : JSON.stringify(body),
    });

  async function handle(route) {
    const req = route.request();
    if (req.method() === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "*",
        },
      });
    }
    const url = new URL(req.url());
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    if (!req.headers().apikey) return reply(route, 401, { message: "Falta la apikey" });

    if (url.pathname === "/auth/v1/signup" && !body?.email) {
      if (!db.anonymous)
        return reply(route, 422, { error_code: "anonymous_provider_disabled", msg: "Anonymous sign-ins are disabled" });
      const id = `u_${db.users.size + 1}`;
      const key = `anon:${id}`;
      db.users.set(key, { id, password: null, anonymous: true });
      return reply(route, 200, { ...session(id, ""), user: { id, email: "", is_anonymous: true } });
    }
    if (
      (url.pathname === "/auth/v1/signup" ||
        url.pathname === "/auth/v1/recover" ||
        (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password")) &&
      captchaFails(body)
    )
      return reply(route, 400, { error_code: "captcha_failed", msg: "captcha protection: request disallowed" });
    if (url.pathname === "/auth/v1/signup") {
      if (db.users.has(body.email))
        return reply(route, 422, { error_code: "user_already_exists", msg: "User already registered" });
      if (body.password.length < 8) return reply(route, 422, { error_code: "weak_password", msg: "weak" });
      const id = `u_${db.users.size + 1}`;
      db.users.set(body.email, { id, password: body.password });
      return reply(route, 200, session(id, body.email));
    }
    if (url.pathname === "/auth/v1/token") {
      if (url.searchParams.get("grant_type") === "password") {
        const user = db.users.get(body.email);
        if (!user || user.password !== body.password)
          return reply(route, 400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
        return reply(route, 200, session(user.id, body.email));
      }
      const id = db.refresh.get(body.refresh_token);
      if (!id) return reply(route, 400, { error_code: "refresh_token_not_found" });
      db.refresh.delete(body.refresh_token);
      db.refreshCount++;
      const email = [...db.users].find(([, u]) => u.id === id)[0];
      return reply(route, 200, session(id, email));
    }
    if (url.pathname === "/auth/v1/logout") return reply(route, 204);
    if (url.pathname === "/auth/v1/recover") {
      db.recoveries.push({ email: body.email, redirectTo: url.searchParams.get("redirect_to") });
      return reply(route, 200, {});
    }

    const token = db.tokens.get((req.headers().authorization ?? "").replace("Bearer ", ""));
    if (!token || token.exp < Date.now()) return reply(route, 401, { message: "JWT expired" });
    const uid = token.id;

    if (url.pathname === "/rest/v1/rpc/delete_my_account") {
      for (const key of [...db.rows.keys()]) if (key.startsWith(`${uid}|`)) db.rows.delete(key);
      for (const [email, u] of db.users) if (u.id === uid) db.users.delete(email);
      return reply(route, 204);
    }
    if (url.pathname === "/auth/v1/user" && req.method() === "GET") {
      const entry = [...db.users].find(([, u]) => u.id === uid);
      return reply(route, 200, { id: uid, email: entry?.[0] ?? "", is_anonymous: false, user_metadata: metadata(uid) });
    }
    // Guardar datos de la cuenta (tu nombre): Supabase los suma a la metadata del usuario
    if (url.pathname === "/auth/v1/user" && req.method() === "PUT" && body.data) {
      const entry = [...db.users].find(([, u]) => u.id === uid);
      entry[1].metadata = { ...entry[1].metadata, ...body.data };
      db.userUpdates.push({ uid, data: body.data });
      return reply(route, 200, { id: uid, email: entry[0], is_anonymous: false, user_metadata: metadata(uid) });
    }
    if (url.pathname === "/auth/v1/user" && req.method() === "PUT" && !body.email) {
      const entry = [...db.users].find(([, u]) => u.id === uid);
      if (entry[1].password === body.password)
        return reply(route, 422, { error_code: "same_password", msg: "same password" });
      entry[1].password = body.password;
      return reply(route, 200, { id: uid, email: entry[0], is_anonymous: false });
    }
    if (url.pathname === "/auth/v1/user" && req.method() === "PUT") {
      if (db.users.has(body.email))
        return reply(route, 422, { error_code: "email_exists", msg: "already been registered" });
      // Con "Confirm email" prendido, Supabase deja el mail pendiente y la cuenta sigue anónima
      if (db.confirmEmail) return reply(route, 200, { id: uid, email: "", new_email: body.email, is_anonymous: true });
      const entry = [...db.users].find(([, u]) => u.id === uid);
      db.users.delete(entry[0]);
      db.users.set(body.email, { id: uid, password: body.password, anonymous: false });
      return reply(route, 200, { id: uid, email: body.email, is_anonymous: false });
    }
    const groupsRoute = handleGroups(route, req, url, body, uid);
    if (groupsRoute) return groupsRoute;
    if (url.pathname === "/rest/v1/numo_docs") {
      const doc = url.searchParams.get("doc")?.replace("eq.", "");
      const mine = [...db.rows].filter(([key]) => key.startsWith(`${uid}|`) && (!doc || key === `${uid}|${doc}`));
      if (req.method() === "GET") {
        const onlyMeta = url.searchParams.get("select") !== "data";
        return reply(
          route,
          200,
          mine.map(([, data]) => (onlyMeta ? { meta: data.meta } : { data })),
        );
      }
      if (req.method() === "POST") {
        if (body.user_id !== uid) return reply(route, 403, { message: "new row violates row-level security policy" });
        db.rows.set(`${uid}|${body.doc}`, body.data);
        return reply(route, 201);
      }
      if (req.method() === "DELETE") {
        for (const [key] of mine) db.rows.delete(key);
        return reply(route, 204);
      }
    }
    return reply(route, 404, { message: "no encontrado" });
  }

  /** Las tablas de grupos compartidos y numo_share_group, con las reglas de acceso de la base. */
  function handleGroups(route, req, url, body, uid) {
    const isMember = g => db.members.some(m => m.group_id === g && m.user_id === uid);
    const isOwner = g => db.groups.get(g)?.owner === uid;
    const eq = key => url.searchParams.get(key)?.replace(/^eq\./, "");
    const inList = key => {
      const v = url.searchParams.get(key) ?? "";
      if (v.startsWith("in.(")) return v.slice(4, -1).split(",");
      if (v.startsWith("eq.")) return [v.slice(3)];
      return null;
    };
    const path = url.pathname;
    const fail = message => reply(route, 400, { code: "P0001", message });
    const valid = token => {
      const i = db.invites.find(x => x.token === token);
      if (!i || i.revoked) return [null, "invite_invalid"];
      if (Date.parse(i.expires_at) < Date.now()) return [null, "invite_expired"];
      if (i.uses >= i.max_uses) return [null, "invite_used_up"];
      return [i];
    };
    if (path === "/rest/v1/rpc/numo_create_invite") {
      if (!isOwner(body.g)) return fail("not_owner");
      for (const i of db.invites) if (i.group_id === body.g) i.revoked = true;
      const token = `t${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.padEnd(64, "0");
      const invite = {
        token,
        group_id: body.g,
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        max_uses: db.groups.get(body.g).data.members.length,
        uses: 0,
        revoked: false,
      };
      db.invites.push(invite);
      return reply(route, 200, [{ token, expires_at: invite.expires_at, max_uses: invite.max_uses }]);
    }
    if (path === "/rest/v1/rpc/numo_revoke_invites") {
      if (!isOwner(body.g)) return fail("not_owner");
      for (const i of db.invites) if (i.group_id === body.g) i.revoked = true;
      return reply(route, 204);
    }
    if (path === "/rest/v1/rpc/numo_preview_invite") {
      const [i, error] = valid(body.token);
      if (!i) return fail(error);
      const g = db.groups.get(i.group_id);
      return reply(route, 200, {
        group_id: g.id,
        name: g.data.name,
        already: isMember(g.id),
        members: g.data.members.map(m => ({
          id: m.id,
          name: m.name,
          taken: db.members.some(x => x.group_id === g.id && x.member_id === m.id),
        })),
      });
    }
    if (path === "/rest/v1/rpc/numo_join_group") {
      const [i, error] = valid(body.token);
      if (!i) return fail(error);
      if (isMember(i.group_id)) return reply(route, 200, i.group_id);
      const g = db.groups.get(i.group_id);
      let slot = body.member;
      if (slot) {
        if (db.members.some(x => x.group_id === g.id && x.member_id === slot)) return fail("member_taken");
      } else {
        const name = String(body.name ?? "").trim();
        if (!name || name.length > 30) return fail("name_invalid");
        slot = `m${Math.max(...g.data.members.map(m => Number(m.id.slice(1)))) + 1}`;
        g.data = { ...g.data, members: [...g.data.members, { id: slot, name }] };
      }
      db.members.push({
        group_id: g.id,
        user_id: uid,
        member_id: slot,
        role: "guest",
        joined_at: new Date().toISOString(),
      });
      i.uses++;
      return reply(route, 200, g.id);
    }
    if (path === "/rest/v1/rpc/numo_set_my_pay") {
      const mine = db.members.find(m => m.group_id === body.g && m.user_id === uid);
      if (!mine) return fail("not_member");
      const g = db.groups.get(body.g);
      g.data = {
        ...g.data,
        members: g.data.members.map(m => {
          if (m.id !== mine.member_id) return m;
          const { pay: _, ...rest } = m;
          return Object.keys(body.pay).length ? { ...rest, pay: body.pay } : rest;
        }),
      };
      return reply(route, 204);
    }
    if (path === "/rest/v1/numo_group_invites") {
      const g = eq("group_id");
      return reply(route, 200, isOwner(g) ? db.invites.filter(i => i.group_id === g && !i.revoked) : []);
    }
    if (path === "/rest/v1/rpc/numo_share_group") {
      if (db.groups.has(body.group_id)) return reply(route, 409, { message: "duplicate key" });
      db.groups.set(body.group_id, { id: body.group_id, owner: uid, data: body.data });
      db.members.push({
        group_id: body.group_id,
        user_id: uid,
        member_id: body.me,
        role: "owner",
        joined_at: new Date().toISOString(),
      });
      for (const e of body.entries)
        db.entries.set(`${body.group_id}|${e.id}`, {
          group_id: body.group_id,
          id: e.id,
          kind: e.kind,
          created_by: uid,
          data: e.data,
        });
      return reply(route, 204);
    }
    if (path === "/rest/v1/numo_groups") {
      const ids = inList("id");
      if (req.method() === "GET")
        return reply(
          route,
          200,
          [...db.groups.values()].filter(g => isMember(g.id) && (!ids || ids.includes(g.id))),
        );
      const g = db.groups.get(eq("id"));
      if (req.method() === "PATCH") {
        if (g && g.owner === uid) g.data = body.data;
        return reply(route, 204);
      }
      if (req.method() === "DELETE") {
        if (g && g.owner === uid) {
          db.groups.delete(g.id);
          db.members = db.members.filter(m => m.group_id !== g.id);
          for (const k of [...db.entries.keys()]) if (k.startsWith(`${g.id}|`)) db.entries.delete(k);
        }
        return reply(route, 204);
      }
    }
    if (path === "/rest/v1/numo_group_members") {
      if (req.method() === "GET") {
        const user = eq("user_id");
        const ids = inList("group_id");
        return reply(
          route,
          200,
          db.members.filter(
            m => isMember(m.group_id) && (!user || m.user_id === user) && (!ids || ids.includes(m.group_id)),
          ),
        );
      }
      if (req.method() === "DELETE") {
        const g = eq("group_id");
        const user = eq("user_id");
        db.members = db.members.filter(
          m => !(m.group_id === g && m.user_id === user && m.role !== "owner" && (user === uid || isOwner(g))),
        );
        return reply(route, 204);
      }
    }
    if (path === "/rest/v1/numo_group_entries") {
      if (req.method() === "GET") {
        const ids = inList("group_id");
        return reply(
          route,
          200,
          [...db.entries.values()].filter(e => isMember(e.group_id) && (!ids || ids.includes(e.group_id))),
        );
      }
      if (req.method() === "POST") {
        const key = `${body.group_id}|${body.id}`;
        const old = db.entries.get(key);
        const allowed = old
          ? (old.created_by === uid || isOwner(body.group_id)) && (body.created_by === uid || isOwner(body.group_id))
          : isMember(body.group_id) && body.created_by === uid;
        if (!allowed) return reply(route, 403, { message: "new row violates row-level security policy" });
        db.entries.set(key, {
          group_id: body.group_id,
          id: body.id,
          kind: body.kind,
          created_by: body.created_by,
          data: body.data,
        });
        return reply(route, 201);
      }
      if (req.method() === "DELETE") {
        const key = `${eq("group_id")}|${decodeURIComponent(eq("id") ?? "")}`;
        const old = db.entries.get(key);
        if (old && (old.created_by === uid || isOwner(old.group_id))) db.entries.delete(key);
        return reply(route, 204);
      }
    }
    return null;
  }

  return {
    db,
    revokeAll() {
      db.tokens.clear();
      db.refresh.clear();
    },
    async attach(context) {
      await context.route(`${SUPABASE}/**`, handle);
      const key = db.captcha ? `, turnstileSiteKey: "1x00000000000000000000AA"` : "";
      await context.route("**/config.js", r =>
        r.fulfill({
          contentType: "text/javascript",
          body: `window.NUMO_CONFIG = { supabaseUrl: "${SUPABASE}", supabaseKey: "sb_publishable_pruebas_e2e_0123456789"${key} };`,
        }),
      );
      // Turnstile simulado: cada render (y cada reset) da un token nuevo al rato, como el de Cloudflare.
      await context.exposeFunction("__issueCaptcha", () => {
        const token = `captcha_${db.captchaIssued.length + 1}`;
        db.captchaIssued.push(token);
        return token;
      });
      await context.route("https://challenges.cloudflare.com/**", r =>
        r.fulfill({
          contentType: "text/javascript",
          body: `(() => {
            const widgets = [];
            const issue = w => setTimeout(async () => w.opts.callback(await window.__issueCaptcha()), 150);
            window.turnstile = {
              render(el, opts) {
                const w = { el, opts };
                widgets.push(w);
                el.dataset.turnstile = opts.sitekey + "|" + opts.action;
                issue(w);
                return widgets.length - 1;
              },
              reset(id) { issue(widgets[id]); },
            };
          })();`,
        }),
      );
    },
  };
}

/** Carga un gasto desde el botón "+" de arriba. */
export async function addExpense(page, { amount, description, cuotas }) {
  await page.locator("#topbar-add").click();
  await page.locator('[data-modal-value="expense"]').click();
  await page.fill('input[name="amount"]', amount);
  await page.fill('input[name="description"]', description);
  if (cuotas) await page.selectOption('select[name="cuotas"]', String(cuotas));
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator("#modal")).not.toBeVisible();
}
