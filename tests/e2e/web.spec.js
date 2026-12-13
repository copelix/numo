/* La versión web publicada: sin Claude, con cuentas propias (Supabase simulado), cabeceras de seguridad y sin conexión. */
import { expect, test } from "@playwright/test";
import { addExpense, app, fakeSupabase, watchErrors } from "./helpers.js";

async function open(context, supabase) {
  if (supabase) await supabase.attach(context);
  const page = await context.newPage();
  const errors = await watchErrors(page);
  await page.goto("/");
  await expect.poll(() => app(page, n => n.Sync.mode)).not.toBe("connecting");
  return { page, errors };
}

async function signUp(page, email, password, button = "auth-signup") {
  await app(page, (n, b) => n.Actions[b](), button);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.locator('.modal button[type="submit"]').click();
}

test("manda las cabeceras de seguridad y no las rompe", async ({ page, request }) => {
  const errors = await watchErrors(page);
  const res = await request.get("/");
  expect(res.headers()["content-security-policy"]).toContain("script-src 'self' https://challenges.cloudflare.com");
  expect(res.headers()["content-security-policy"]).toContain("frame-src https://challenges.cloudflare.com");
  expect(res.headers()["x-frame-options"]).toBe("DENY");
  await page.goto("/");
  await expect(page.locator(".page-title")).toBeVisible();
  expect(errors).toEqual([]);
});

test("sin cuenta guarda en el navegador y abre sin conexión", async ({ context }) => {
  const { page } = await open(context);
  expect(await app(page, n => n.Sync.mode)).toBe("local");
  await addExpense(page, { amount: "4321", description: "Sin cuenta" });
  expect(await page.evaluate(() => localStorage.getItem("cuentas-claras:cache"))).toContain("Sin cuenta");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // la segunda carga ya queda guardada
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".nav--tabbar")).toBeVisible();
  expect(await app(page, n => n.Store.state.expenses.some(e => e.description === "Sin cuenta"))).toBe(true);
  await context.setOffline(false);
});

test("crear cuenta, entrar en otro dispositivo y ver lo mismo", async ({ browser }) => {
  const supabase = fakeSupabase();
  const a = await browser.newContext(),
    b = await browser.newContext();
  const { page: one } = await open(a, supabase);
  await app(one, n => n.Store.commit(s => n.Demo.remove(s)));
  await addExpense(one, { amount: "1500", description: "Antes de la cuenta" });
  await signUp(one, "mateo@ejemplo.com", "clave-segura-1");
  await expect.poll(() => app(one, n => `${n.Sync.provider}/${n.Sync.status}`)).toBe("numo/synced");
  expect(JSON.stringify([...supabase.db.rows.values()])).toContain("Antes de la cuenta");

  const { page: two } = await open(b, supabase);
  await signUp(two, "mateo@ejemplo.com", "clave-segura-1");
  await expect(two.locator("[data-auth-error]")).toHaveText(/ya tiene cuenta/);
  await two.getByRole("button", { name: "Ya tengo cuenta" }).click();
  await two.fill('input[name="email"]', "mateo@ejemplo.com");
  await two.fill('input[name="password"]', "otra-clave");
  await two.locator('.modal button[type="submit"]').click();
  await expect(two.locator("[data-auth-error]")).toHaveText(/no coinciden/);
  await two.fill('input[name="password"]', "clave-segura-1");
  await two.locator('.modal button[type="submit"]').click();
  await expect
    .poll(() => app(two, n => n.Store.state.expenses.some(e => e.description === "Antes de la cuenta")))
    .toBe(true);

  await addExpense(two, { amount: "800", description: "Desde la compu" });
  await expect.poll(() => JSON.stringify([...supabase.db.rows.values()]).includes("Desde la compu")).toBe(true);
  await one.evaluate(() => dispatchEvent(new Event("focus")));
  await expect
    .poll(() => app(one, n => n.Store.state.expenses.some(e => e.description === "Desde la compu")))
    .toBe(true);
  await a.close();
  await b.close();
});

test("renueva la sesión sola y, si se cae, sigue guardando en el navegador", async ({ context }) => {
  const supabase = fakeSupabase({ expiresIn: 62 }); // vence enseguida: se renueva 60 s antes
  const { page } = await open(context, supabase);
  await signUp(page, "ana@ejemplo.com", "clave-segura-2");
  await expect.poll(() => app(page, n => n.Sync.status)).toBe("synced");
  await page.waitForTimeout(2500);
  await addExpense(page, { amount: "100", description: "Tras renovar" });
  await expect.poll(() => supabase.db.refreshCount).toBeGreaterThan(0);
  await expect.poll(() => app(page, n => n.Sync.status)).toBe("synced");

  supabase.revokeAll();
  await addExpense(page, { amount: "200", description: "Sin sesión" });
  await expect.poll(() => app(page, n => n.Sync.mode)).toBe("local");
  await expect(page.locator(".toast")).toContainText("Tu sesión se cerró");
  expect(await page.evaluate(() => localStorage.getItem("cuentas-claras:cache"))).toContain("Sin sesión");
});

test("borrar la cuenta elimina los datos de la nube", async ({ context }) => {
  const supabase = fakeSupabase();
  const { page } = await open(context, supabase);
  await signUp(page, "leo@ejemplo.com", "clave-segura-3");
  await expect.poll(() => supabase.db.rows.size).toBeGreaterThan(0);
  await app(page, n => n.Router.go("cuenta"));
  await page.getByRole("button", { name: "Borrar mi cuenta y mis datos" }).click();
  await page.locator('[data-modal-value="ok"]').click();
  await expect.poll(() => supabase.db.rows.size).toBe(0);
  expect(supabase.db.users.size).toBe(0);
  await expect.poll(() => app(page, n => n.Sync.mode)).toBe("local");
});

test("trae el dólar solo, respeta la política de seguridad y se puede cambiar a blue", async ({ context }) => {
  const { page, errors } = await open(context);
  await expect.poll(() => app(page, n => n.Store.state.settings.rates.ARS)).toBe(1570);
  await app(page, n => n.Router.go("cambio"));
  await expect(page.locator("[data-dolar-status]")).toContainText("Fuente: DolarAPI");
  await expect(page.locator("#rate-ARS")).toBeDisabled();
  await page.selectOption("#set-dolar", "blue");
  await expect.poll(() => app(page, n => n.Store.state.settings.rates.ARS)).toBe(1595);
  await expect(page.getByText("Con tarjeta siempre se usa el oficial.")).toBeVisible();
  await page.selectOption("#set-dolar", "manual");
  await expect(page.locator("#rate-ARS")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("compartir un grupo: los miembros lo ven, cada uno edita lo suyo y los cambios llegan a los demás", async ({
  browser,
}) => {
  const supabase = fakeSupabase();
  const a = await browser.newContext();
  const b = await browser.newContext();
  const { page: owner, errors } = await open(a, supabase);
  await app(owner, n => n.Store.commit(s => n.Demo.remove(s)));
  await signUp(owner, "duenio@ejemplo.com", "clave-segura-1");
  await expect.poll(() => app(owner, n => `${n.Sync.provider}/${n.Sync.status}`)).toBe("numo/synced");

  // Un grupo local con un gasto, que el dueño comparte
  await app(owner, n => {
    n.Store.commit(state => {
      state.shared.push(
        n.Schema.sharedEvent({
          id: "viejo-id",
          name: "Viaje a Córdoba",
          currency: "ARS",
          personal: "auto",
          members: [
            { id: "m1", name: "Mateo" },
            { id: "m2", name: "Ana" },
          ],
          items: [
            {
              id: "i1",
              description: "Nafta",
              amount: 40000,
              payers: [{ m: "m1", amount: 40000 }],
              split: { mode: "equal", among: ["m1", "m2"] },
            },
          ],
          payments: [],
        }),
      );
      n.Finance.settle();
    });
    n.UIState.sharedId = "viejo-id";
    n.Router.go("compartido");
  });
  await owner.getByRole("button", { name: "Compartir" }).click();
  await owner.locator("#modal").getByRole("button", { name: "Compartir" }).click();
  await expect(owner.locator(".toast")).toContainText("mandá el link para invitar");
  await expect(owner.locator("[data-invite-link]")).toHaveValue(/#\/unirse\//);
  await owner.locator("#modal").getByRole("button", { name: "Listo" }).click();
  expect(supabase.db.groups.size).toBe(1);
  const groupId = [...supabase.db.groups.keys()][0];
  expect(groupId).toMatch(/^[0-9a-f-]{36}$/);
  expect([...supabase.db.entries.values()].map(e => e.id)).toEqual(["i1"]);
  // En el documento "core" del dueño queda solo lo suyo del grupo, no los gastos
  await expect
    .poll(() => JSON.stringify([...supabase.db.rows].filter(([k]) => k.endsWith("|core")).map(([, v]) => v.shared)))
    .toContain('"shared":true');
  const ownerId = supabase.db.users.get("duenio@ejemplo.com").id;
  const stub = supabase.db.rows.get(`${ownerId}|core`).shared.find(g => g.id === groupId);
  expect(stub).toEqual({ id: groupId, shared: true, personal: "auto", categoryId: "comida" });

  // Ana tiene cuenta y es miembro (el link para unirse llega en la parte B)
  const { page: ana } = await open(b, supabase);
  await signUp(ana, "ana@ejemplo.com", "clave-segura-2");
  await expect.poll(() => app(ana, n => n.Sync.status)).toBe("synced");
  const anaId = supabase.db.users.get("ana@ejemplo.com").id;
  supabase.db.members.push({
    group_id: groupId,
    user_id: anaId,
    member_id: "m2",
    role: "guest",
    joined_at: "2026-12-12T00:00:00Z",
  });
  await ana.evaluate(() => dispatchEvent(new Event("focus")));
  await expect.poll(() => app(ana, n => n.Store.state.shared.some(g => g.name === "Viaje a Córdoba"))).toBe(true);

  await app(
    ana,
    (n, id) => {
      n.UIState.sharedId = id;
      n.Router.go("compartido");
    },
    groupId,
  );
  await expect(ana.getByText("te sumaste como Ana")).toBeVisible();
  await expect(ana.getByRole("button", { name: "Editar" })).toHaveCount(0);
  // No puede cambiar lo que cargó el dueño
  await ana.getByRole("button", { name: /Nafta/ }).click();
  await expect(ana.locator(".toast")).toContainText("Lo cargó otra persona");
  // Carga lo suyo
  await ana.locator('[data-action="add-shared-item"]').click();
  await ana.fill('input[name="description"]', "Asado");
  await ana.fill('input[name="amount"]', "30000");
  await ana.locator('.modal button[type="submit"]').click();
  await expect
    .poll(() => [...supabase.db.entries.values()].find(e => e.data.description === "Asado")?.created_by)
    .toBe(anaId);

  // Al dueño le llega el gasto de Ana, y su parte entra a sus gastos
  await owner.evaluate(() => dispatchEvent(new Event("focus")));
  await expect
    .poll(() => app(owner, (n, id) => n.Store.state.shared.find(g => g.id === id)?.items.length, groupId))
    .toBe(2);
  await expect
    .poll(() =>
      app(owner, n =>
        n.Store.state.expenses
          .filter(e => e.shared)
          .map(e => e.amount)
          .sort(),
      ),
    )
    .toEqual([15000, 20000]);
  expect(errors).toEqual([]);
  await a.close();
  await b.close();
});

test("invitar con un link: entrar sin cuenta, elegir quién sos, ver el grupo, y el dueño puede sacarte", async ({
  browser,
}) => {
  const supabase = fakeSupabase();
  const a = await browser.newContext();
  const b = await browser.newContext();
  const { page: owner, errors } = await open(a, supabase);
  await app(owner, n => n.Store.commit(s => n.Demo.remove(s)));
  await signUp(owner, "duenio@ejemplo.com", "clave-segura-1");
  await expect.poll(() => app(owner, n => n.Sync.status)).toBe("synced");
  await app(owner, n => {
    n.Store.commit(state => {
      state.shared.push(
        n.Schema.sharedEvent({
          id: "33333333-3333-3333-3333-333333333333",
          name: "Asado",
          currency: "ARS",
          personal: "auto",
          members: [
            { id: "m1", name: "Mateo" },
            { id: "m2", name: "Ana" },
          ],
          items: [
            {
              id: "i1",
              description: "Carne",
              amount: 40000,
              payers: [{ m: "m1", amount: 40000 }],
              split: { mode: "equal", among: ["m1", "m2"] },
            },
          ],
          payments: [],
        }),
      );
    });
    n.UIState.sharedId = "33333333-3333-3333-3333-333333333333";
    n.Router.go("compartido");
  });
  // Al compartir se abre el link para invitar
  await owner.getByRole("button", { name: "Compartir" }).click();
  await owner.locator("#modal").getByRole("button", { name: "Compartir" }).click();
  const linkBox = owner.locator("[data-invite-link]");
  await expect(linkBox).toBeVisible();
  await expect(owner.locator("#modal")).toContainText("sirve para hasta 2 personas");
  const link = await linkBox.inputValue();
  expect(link).toMatch(/#\/unirse\/[A-Za-z0-9]{20,}$/);
  await owner.locator("#modal").getByRole("button", { name: "Listo" }).click();

  // Ana abre el link en su celular, tiene que crear una cuenta y después elige quién es
  const ana = await b.newPage();
  await watchErrors(ana);
  await supabase.attach(b);
  await ana.goto(link.replace(/^https?:\/\/[^/]+/, ""));
  const modal = ana.locator("#modal");
  await expect(modal).toContainText("Te invitaron a un grupo de Numo");
  expect(await ana.evaluate(() => location.hash)).toBe("");
  await expect(modal.getByRole("button", { name: "Entrar sin cuenta" })).toHaveCount(0);
  await modal.getByRole("button", { name: "Crear cuenta" }).click();
  await ana.fill('input[name="email"]', "ana@ejemplo.com");
  await ana.fill('input[name="password"]', "clave-segura-2");
  await ana.locator('.modal button[type="submit"]').click();
  await expect(modal).toContainText("Sumarte a “Asado”");
  await expect(modal.getByLabel("Mateo")).toHaveCount(0); // ya tiene cuenta: no se puede elegir
  await modal.getByLabel("Ana").check();
  await modal.getByRole("button", { name: "Sumarme" }).click();
  await expect(ana.getByText("te sumaste como Ana")).toBeVisible();
  await expect(ana.getByRole("button", { name: /Carne/ })).toBeVisible();
  expect(await app(ana, n => n.Cloud.isAnonymous)).toBe(false);

  // Ana carga sus datos para que le paguen
  await ana.getByRole("button", { name: "Mis datos para pagar" }).click();
  await ana.fill('input[name="mp"]', "ana.mp");
  await ana.locator('.modal button[type="submit"]').click();
  await expect
    .poll(() => supabase.db.groups.get("33333333-3333-3333-3333-333333333333").data.members[1].pay)
    .toEqual({ mp: "ana.mp" });

  // El link ya no sirve para alguien más (máximo: tantas personas como miembros, y Mateo era el dueño)
  expect(supabase.db.invites.at(-1).uses).toBe(1);

  // El dueño ve que Ana se sumó y la saca
  await owner.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(owner.getByText(/Se sumó el/)).toBeVisible();
  await owner.getByRole("button", { name: "Sacar a Ana del grupo" }).click();
  await owner.locator("#modal").getByRole("button", { name: "Sacar" }).click();
  await expect(owner.getByText("Todavía no se sumó")).toBeVisible();
  // A Ana le desaparece el grupo
  await ana.evaluate(() => dispatchEvent(new Event("focus")));
  await expect
    .poll(() => app(ana, n => n.Store.state.shared.some(g => g.id === "33333333-3333-3333-3333-333333333333")))
    .toBe(false);
  expect(errors).toEqual([]);
  await a.close();
  await b.close();
});

test("un link pide entrar con una cuenta, y uno que no existe explica qué pasa", async ({ browser }) => {
  const supabase = fakeSupabase();
  const b = await browser.newContext();
  await supabase.attach(b);
  const page = await b.newPage();
  await watchErrors(page);
  await page.goto("/#/unirse/abcdefghijklmnopqrstuvwxyz0123456789");
  const modal = page.locator("#modal");
  await expect(modal).toContainText("necesitás una cuenta de Numo");
  await modal.getByRole("button", { name: "Ya tengo cuenta" }).click();
  await expect(modal).toContainText("Entrar a tu cuenta");
  await modal.getByRole("button", { name: "Cancelar" }).click();
  // Con la app ya abierta (solo cambia la dirección), y un link que no existe
  await page.evaluate(() => {
    location.hash = "#/unirse/zyxwvutsrqponmlkjihgfedcba9876543210";
  });
  await modal.getByRole("button", { name: "Crear cuenta" }).click();
  await page.fill('input[name="email"]', "nueva@ejemplo.com");
  await page.fill('input[name="password"]', "clave-segura-3");
  await page.locator('.modal button[type="submit"]').click();
  await expect(modal).toContainText("Este link no existe o lo cancelaron");
  await b.close();
});

test("quien ya había entrado sin cuenta puede guardar un mail", async ({ browser }) => {
  const supabase = fakeSupabase();
  const b = await browser.newContext();
  const { page } = await open(b, supabase);
  // Una cuenta sin mail de antes (ya no se pueden crear así)
  await app(page, async n => {
    n.Cloud.keep(await n.Cloud.request("/auth/v1/signup", { method: "POST", auth: false, body: {} }));
    await n.Sync.signedIn();
  });
  expect(await app(page, n => n.Cloud.isAnonymous)).toBe(true);
  await app(page, n => n.Router.go("cuenta"));
  await page.getByRole("button", { name: "Guardar con un mail" }).click();
  await page.fill('input[name="email"]', "ana@ejemplo.com");
  await page.fill('input[name="password"]', "clave-segura-2");
  // Si Supabase pidiera confirmar el mail, se avisa y la cuenta sigue como estaba
  supabase.db.confirmEmail = true;
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator("[data-auth-error]")).toContainText("confirmar el mail");
  expect(await app(page, n => n.Cloud.isAnonymous)).toBe(true);
  supabase.db.confirmEmail = false;
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator(".toast")).toContainText("ana@ejemplo.com");
  expect(await app(page, n => n.Cloud.isAnonymous)).toBe(false);
  await b.close();
});

test("olvidé mi contraseña: pedir el mail, volver con el link y elegir una nueva", async ({ browser }) => {
  const supabase = fakeSupabase();
  const b = await browser.newContext();
  const { page, errors } = await open(b, supabase);
  await signUp(page, "ana@ejemplo.com", "clave-vieja-1");
  await expect.poll(() => app(page, n => n.Sync.mode)).toBe("cloud");
  await app(page, n => n.Cloud.signOut());

  // 1) Desde Entrar, pide el mail
  await app(page, n => n.Actions["auth-login"]());
  await page.getByRole("button", { name: "¿Olvidaste tu contraseña?" }).click();
  await page.fill('input[name="email"]', "Ana@Ejemplo.com");
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator(".toast")).toContainText("te llegó un link");
  expect(supabase.db.recoveries).toEqual([{ email: "ana@ejemplo.com", redirectTo: `${new URL(page.url()).origin}/` }]);

  // 2) Vuelve con el link del mail y elige otra
  await page.goto("about:blank"); // el link del mail abre la página de cero
  await page.goto(`/${supabase.db.recoveryLink("ana@ejemplo.com")}`);
  await expect(page.getByRole("heading", { name: "Elegí tu contraseña nueva" })).toBeVisible();
  expect(page.url()).not.toContain("access_token");
  await page.fill('input[name="password"]', "clave-vieja-1");
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator("[data-auth-error]")).toContainText("misma contraseña");
  await page.fill('input[name="password"]', "clave-nueva-2");
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator(".toast")).toContainText("contraseña nueva");
  expect(supabase.db.users.get("ana@ejemplo.com").password).toBe("clave-nueva-2");
  expect(await app(page, n => n.Sync.mode)).toBe("cloud");

  // 3) Un link vencido avisa en vez de romper
  await page.goto("about:blank");
  await page.goto("/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid");
  await expect(page.locator(".toast")).toContainText("venció");
  // el único error es el 422 de "misma contraseña", que se probó a propósito
  expect(errors.filter(e => !e.includes("422"))).toEqual([]);
  await b.close();
});

test("verificación anti-robots: crear cuenta, entrar y recuperar la contraseña mandan un token nuevo cada vez", async ({
  browser,
}) => {
  const supabase = fakeSupabase({ captcha: true });
  const context = await browser.newContext();
  const { page, errors } = await open(context, supabase);
  // Crear cuenta: aparece la verificación y el token llega a Supabase
  await signUp(page, "robot@no.com", "clave-segura-1");
  await expect.poll(() => app(page, n => `${n.Sync.provider}/${n.Sync.status}`)).toBe("numo/synced");
  expect(supabase.db.captchaUsed).toEqual(["captcha_1"]);
  await app(page, n => n.Sync.signOut());
  // Entrar: con una contraseña mal, falla, y el reintento usa un token nuevo
  await app(page, n => n.Actions["auth-login"]());
  await expect(page.locator("[data-captcha]")).toHaveAttribute("data-turnstile", /\|login$/);
  await page.fill('input[name="email"]', "robot@no.com");
  await page.fill('input[name="password"]', "otra-clave-mal");
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator("[data-auth-error]")).toHaveText("El mail o la contraseña no coinciden.");
  await page.fill('input[name="password"]', "clave-segura-1");
  await page.locator('.modal button[type="submit"]').click();
  await expect.poll(() => app(page, n => `${n.Sync.provider}/${n.Sync.status}`)).toBe("numo/synced");
  expect(supabase.db.captchaUsed).toHaveLength(3);
  expect(new Set(supabase.db.captchaUsed).size).toBe(3);
  await app(page, n => n.Sync.signOut());
  // Olvidé mi contraseña: también pide la verificación
  await app(page, n => n.Forms.forgotPassword("robot@no.com"));
  await expect(page.locator("[data-captcha]")).toHaveAttribute("data-turnstile", /\|recover$/);
  await page.locator('.modal button[type="submit"]').click();
  await expect.poll(() => supabase.db.recoveries.length).toBe(1);
  await expect(page.getByText("Si hay una cuenta con ese mail, te llegó un link", { exact: false })).toBeVisible();
  await expect(page.locator("[data-captcha]")).toBeHidden();
  expect(supabase.db.captchaUsed).toHaveLength(4);
  // Si Supabase rechaza el token, se explica
  supabase.db.captcha = "rechazar";
  await app(page, n => n.Actions["auth-login"]());
  await page.fill('input[name="email"]', "robot@no.com");
  await page.fill('input[name="password"]', "clave-segura-1");
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator("[data-auth-error]")).toContainText("no sos un robot");
  expect(errors).toEqual([]);
  await context.close();
});
