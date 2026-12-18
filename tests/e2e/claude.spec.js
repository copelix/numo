/* La app dentro de Claude: guarda en la cuenta de Claude (simulada) y sincroniza entre dispositivos. */
import { expect, test } from "@playwright/test";
import { addExpense, app, mockClaude, watchErrors } from "./helpers.js";

const VIEWS = [
  "inicio",
  "movimientos",
  "suscripciones",
  "informes",
  "mas",
  "cuotas",
  "compartidos",
  "inflacion",
  "pagos",
  "metas",
  "topes",
  "ajustes",
  "cambio",
  "datos",
  "cuenta",
  "categorias",
];

async function open(context, store) {
  await mockClaude(context, store);
  const page = await context.newPage();
  const errors = await watchErrors(page);
  await page.goto("/");
  await expect.poll(() => app(page, n => `${n.Sync.mode}/${n.Sync.status}`)).toBe("cloud/synced");
  return { page, errors };
}

test("abre y recorre todas las vistas en los dos temas, sin errores ni desbordes", async ({ context }) => {
  const { page, errors } = await open(context, new Map());
  for (const theme of ["dark", "light"]) {
    await app(
      page,
      (n, t) =>
        n.Store.commit(s => {
          s.settings.theme = t;
        }),
      theme,
    );
    await expect(page.locator("html")).toHaveAttribute("data-numo-theme", theme);
    for (const view of VIEWS) {
      await app(page, (n, v) => n.Router.go(v), view);
      await expect(page.locator(".page-title")).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${theme}/${view} sin scroll lateral`,
      ).toBe(true);
    }
  }
  expect(errors).toEqual([]);
});

test("Inicio: el próximo pago con la semana que viene, el logo al pie, y el gráfico se recorre con el dedo sin seleccionar texto", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const { page, errors } = await open(context, new Map());
  const next = await app(page, n => n.Finance.upcoming()[0]);
  const card = page.locator(".next-pay");
  await expect(card).toBeVisible();
  await expect(card.locator(".next-pay__name")).toHaveText(next.name);
  // La semana que viene: 7 días, con el del pago marcado
  await expect(card.locator(".next-pay__day")).toHaveCount(7);
  if (next.days < 7)
    await expect(card.locator(".next-pay__day.is-due .next-pay__n")).toHaveText(String(Number(next.date.slice(8))));
  await expect(card).toContainText("Próximo pago");
  // Sin el degradé de antes ni el pie con la versión y el estado de guardado
  await expect(page.locator(".hero")).toHaveCount(0);
  await expect(page.getByText(/Numo v\d/)).toHaveCount(0);
  // En su lugar, solo el logo
  await expect(page.locator(".brand-foot svg")).toHaveCount(1);
  // La versión queda en Ajustes generales
  await app(page, n => n.Router.go("ajustes"));
  await expect(page.getByText(/^Numo \d/)).toBeVisible();
  await app(page, n => n.Router.go("inicio"));

  // El gráfico no se selecciona como texto y muestra el día que se toca
  const chart = page.locator("#month-chart");
  expect(await chart.evaluate(el => getComputedStyle(el).userSelect)).toBe("none");
  const box = await chart.locator(".mchart__hit").boundingBox();
  await chart.locator(".mchart__hit").dispatchEvent("pointerdown", {
    pointerType: "touch",
    pointerId: 1,
    clientX: box.x + 2,
    clientY: box.y + box.height / 2,
  });
  await expect(chart.locator(".mchart__tip")).toContainText("Día 1");
  // Al soltar el dedo (sale del gráfico) el detalle sigue a la vista; con el mouse, se va
  await chart.locator(".mchart__hit").dispatchEvent("pointerleave", { pointerType: "touch" });
  await expect(chart.locator(".mchart__tip")).toBeVisible();
  await chart.locator(".mchart__hit").dispatchEvent("pointerleave", { pointerType: "mouse" });
  await expect(chart.locator(".mchart__tip")).toBeHidden();
  expect(errors).toEqual([]);
  await context.close();
});

test("Inicio: el gráfico muestra la proyección del mes sin la línea del presupuesto, y los pagos de la semana van en celeste", async ({
  context,
}) => {
  const { page, errors } = await open(context, new Map());
  // Un pago agendado para el último día del mes, así siempre queda algo por delante
  const { last, projection } = await app(page, n => {
    const today = n.Dates.today();
    const first = n.Dates.parse(`${today.slice(0, 7)}-01`);
    const last = `${today.slice(0, 7)}-${n.Dates.pad(n.Dates.daysInMonth(first.getFullYear(), first.getMonth()))}`;
    n.Store.commit(s => {
      s.settings.monthlyBudget = 900000;
      s.subscriptions.push({
        ...s.subscriptions[0],
        id: "fin-de-mes",
        name: "Pago de fin de mes",
        amount: 50000,
        currency: "ARS",
        nextDate: last,
        anchorDay: Number(last.slice(8)),
      });
    });
    n.Router.go("inicio");
    return { last, projection: n.MonthChart.data().projection };
  });
  expect(projection.length).toBeGreaterThan(0);
  const card = page.locator(".mchart-card");
  await expect(card.locator(".mchart__forecast")).toContainText("Si seguís como venís, cerrarías el mes en unos");
  await expect(card.locator(".mchart__plan")).toHaveCount(1);
  await expect(card.locator(".mchart__legend")).toContainText("Proyección");
  // El presupuesto ya no va en el gráfico (sigue en el resumen del mes)
  await expect(card.getByText("Presupuesto")).toHaveCount(0);
  await expect(page.locator(".balance__budget")).toBeVisible();
  // Al tocar el último día, el detalle dice la proyección de ese día
  const hit = card.locator(".mchart__hit");
  const box = await hit.boundingBox();
  await hit.dispatchEvent("pointerdown", {
    pointerType: "mouse",
    clientX: box.x + box.width - 1,
    clientY: box.y + box.height / 2,
  });
  await expect(card.locator(".mchart__tip")).toContainText(`Día ${Number(last.slice(8))}`);
  await expect(card.locator(".mchart__tip")).toContainText("Proyección:");
  // Los pagos que vencen pronto llevan el degradé celeste de Numo, no el rojo de antes
  const soon = page.locator(".item--soon").first();
  await expect(soon).toBeVisible();
  const bg = await soon.evaluate(el => getComputedStyle(el).backgroundImage);
  expect(bg).toMatch(/rgba\((116, 172, 223|61, 139, 214)/);
  expect(errors).toEqual([]);
});

test("carga un gasto con decimales y lo guarda en la cuenta", async ({ context }) => {
  const store = new Map();
  const { page } = await open(context, store);
  await addExpense(page, { amount: "1.234,50", description: "Librería" });
  const saved = await app(page, n => n.Store.state.expenses.find(e => e.description === "Librería").amount);
  expect(saved).toBe(1234.5);
  await expect.poll(() => [...store.values()].some(v => v.includes("Librería"))).toBe(true);
});

test("un gasto en 12 cuotas registra la primera y programa el resto", async ({ context }) => {
  const { page } = await open(context, new Map());
  await addExpense(page, { amount: "240000", description: "Celular", cuotas: 12 });
  const plan = await app(page, n => n.Store.state.installments.find(p => p.description === "Celular"));
  expect(plan).toMatchObject({ amount: 20000, count: 12, done: 1, paymentMethod: "Tarjeta de crédito" });
  await app(page, n => n.Router.go("cuotas"));
  await expect(page.getByRole("button", { name: /Celular 1\/12/ })).toBeVisible();
});

test("lo que cargás en un dispositivo aparece en el otro", async ({ browser }) => {
  const store = new Map();
  const a = await browser.newContext(),
    b = await browser.newContext();
  const { page: one } = await open(a, store);
  await addExpense(one, { amount: "5000", description: "Desde el celular" });
  await expect.poll(() => [...store.values()].some(v => v.includes("Desde el celular"))).toBe(true);
  const { page: two } = await open(b, store);
  expect(await app(two, n => n.Store.state.expenses.some(e => e.description === "Desde el celular"))).toBe(true);
  await a.close();
  await b.close();
});

test("gastos compartidos: divide, calcula quién le paga a quién y arma el resumen", async ({ context }) => {
  const { page } = await open(context, new Map());
  await app(page, n => n.Router.go("compartidos"));
  await page.getByRole("button", { name: "Nuevo" }).click();
  await page.fill('input[name="name"]', "Viaje a Bariloche");
  await page.fill('input[name="member-new"]', "Mateo");
  await page.fill('input[name="more"]', "Sofía, Martín");
  await page.locator('.modal button[type="submit"]').click();
  // Se abre solo el primer gasto
  await page.fill('input[name="description"]', "Alojamiento");
  await page.fill('input[name="amount"]', "90000");
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.getByText("Sofía → Mateo")).toBeVisible();
  await expect(page.getByText("Martín → Mateo")).toBeVisible();
  // Sin portapapeles, el resumen se muestra para copiar a mano
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("sin portapapeles"));
  });
  await page.getByRole("button", { name: "Mandar al grupo" }).click();
  await expect(page.locator("#share-text")).toHaveValue(/Sofía le pasa \$\s?30\.000 a Mateo/);
});

test("la barra de abajo lleva a Gastos compartidos, e Informes está en Más", async ({ context }) => {
  const { page } = await open(context, new Map());
  const tabbar = page.locator(".nav--tabbar");
  await expect(tabbar.getByRole("link")).toHaveText(["Inicio", "Movimientos", "Suscrip.", "Compartidos", "Más"]);
  await tabbar.getByRole("link", { name: "Compartidos" }).click();
  await expect(page.locator(".page-title")).toHaveText("Gastos compartidos");
  await expect(tabbar.getByRole("link", { name: "Compartidos" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".back-link")).toHaveCount(0);
  await tabbar.getByRole("link", { name: "Más" }).click();
  await page.getByRole("link", { name: /Informes/ }).click();
  await expect(page.locator(".page-title")).toHaveText("Informes");
  await expect(page.locator(".back-link")).toHaveText("Más");
  await expect(tabbar.getByRole("link", { name: "Más" })).toHaveAttribute("aria-current", "page");
  // La barra entra en un celular chico sin cortarse (la píldora se acomoda al nuevo ancho)
  await page.setViewportSize({ width: 360, height: 740 });
  await expect.poll(() => tabbar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("barra de abajo: la pestaña activa se estira con su nombre y la píldora celeste se desliza hasta ella", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  });
  const { page, errors } = await open(context, new Map());
  const tabbar = page.locator(".nav--tabbar");
  const pill = tabbar.locator(".nav__pill");
  const lined = async name => {
    const link = tabbar.getByRole("link", { name });
    await expect(link).toHaveAttribute("aria-current", "page");
    // Cuando termina de moverse, la píldora tapa justo la pestaña activa
    await expect
      .poll(async () => {
        const [p, l] = await Promise.all([pill.boundingBox(), link.boundingBox()]);
        return Math.abs(p.x - l.x) < 1.5 && Math.abs(p.width - l.width) < 1.5;
      })
      .toBe(true);
    // Solo la activa muestra el nombre
    const shown = await tabbar
      .locator(".nav__link span")
      .evaluateAll(spans => spans.map(s => getComputedStyle(s).opacity === "1"));
    expect(shown.filter(Boolean)).toHaveLength(1);
    expect(await link.locator("span").evaluate(s => getComputedStyle(s).opacity)).toBe("1");
  };
  await lined("Inicio");
  // Las pestañas no se rearman al navegar (si no, no habría animación)
  await tabbar.evaluate(nav => {
    nav.querySelector(".nav__link").dataset.same = "sí";
  });
  await tabbar.getByRole("link", { name: "Compartidos" }).tap();
  await expect(page.locator(".page-title")).toHaveText("Gastos compartidos");
  // A mitad de camino la píldora todavía se está moviendo
  expect(await pill.evaluate(p => p.getAnimations().length)).toBeGreaterThan(0);
  await lined("Compartidos");
  expect(await tabbar.locator(".nav__link").first().getAttribute("data-same")).toBe("sí");
  // En Informes (dentro de Más) queda marcada Más
  await app(page, n => n.Router.go("informes"));
  await lined("Más");
  // Al cambiar el ancho, la píldora se acomoda
  await page.setViewportSize({ width: 360, height: 740 });
  await lined("Más");
  await expect.poll(() => tabbar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  // El nombre más largo entra entero en un celular chico, aunque la letra del celular sea más ancha
  await page.addStyleTag({ content: ".nav--tabbar .nav__link span { letter-spacing: 0.06em; }" });
  await app(page, n => n.Router.go("compartidos"));
  await lined("Compartidos");
  const label = tabbar.getByRole("link", { name: "Compartidos" }).locator("span");
  expect(await label.evaluate(s => s.scrollWidth <= s.clientWidth + 1)).toBe(true);
  const [l, a] = await Promise.all([
    label.boundingBox(),
    tabbar.getByRole("link", { name: "Compartidos" }).boundingBox(),
  ]);
  expect(l.x + l.width).toBeLessThanOrEqual(a.x + a.width);
  // El "+" de arriba va en el mismo celeste que la píldora
  const [addBg, pillBg] = await Promise.all([
    page.locator("#topbar-add").evaluate(b => getComputedStyle(b).backgroundImage),
    pill.evaluate(p => getComputedStyle(p).backgroundImage),
  ]);
  expect(addBg).toBe(pillBg);
  expect(addBg).toContain("gradient");
  expect(errors).toEqual([]);
  await context.close();
});

test("barra de abajo: deslizar el dedo lleva la píldora de pestaña en pestaña y al soltar cambia de pantalla", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  });
  const { page, errors } = await open(context, new Map());
  const tabbar = page.locator(".nav--tabbar");
  const tab = name => tabbar.getByRole("link", { name });
  const center = async name => {
    const b = await tab(name).boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const fire = (type, { x, y }) =>
    tabbar.dispatchEvent(type, {
      pointerType: "touch",
      pointerId: 7,
      isPrimary: true,
      button: 0,
      clientX: x,
      clientY: y,
    });
  const start = await center("Inicio");
  await tab("Inicio").dispatchEvent("pointerdown", {
    pointerType: "touch",
    pointerId: 7,
    isPrimary: true,
    button: 0,
    clientX: start.x,
    clientY: start.y,
  });
  // Mientras se desliza: la píldora sigue al dedo, pero la pantalla todavía no cambia
  await fire("pointermove", { x: start.x + 20, y: start.y });
  await expect(tabbar).toHaveClass(/is-dragging/);
  await fire("pointermove", await center("Suscrip."));
  await expect(tab("Suscrip.")).toHaveAttribute("aria-current", "page");
  await fire("pointermove", await center("Compartidos"));
  await expect(tab("Compartidos")).toHaveAttribute("aria-current", "page");
  await expect(tab("Suscrip.")).not.toHaveAttribute("aria-current", "page");
  await expect(page.locator(".page-title")).toHaveText("Inicio");
  // Al soltar, cambia a la pestaña elegida
  await fire("pointerup", await center("Compartidos"));
  await expect(page.locator(".page-title")).toHaveText("Gastos compartidos");
  await expect(tabbar).not.toHaveClass(/is-dragging/);
  // Si el gesto se cancela, vuelve a la pestaña de antes sin cambiar de pantalla
  const from = await center("Compartidos");
  await tab("Compartidos").dispatchEvent("pointerdown", {
    pointerType: "touch",
    pointerId: 8,
    isPrimary: true,
    button: 0,
    clientX: from.x,
    clientY: from.y,
  });
  const to = await center("Movimientos");
  await tabbar.dispatchEvent("pointermove", { pointerType: "touch", pointerId: 8, clientX: to.x, clientY: to.y });
  await expect(tab("Movimientos")).toHaveAttribute("aria-current", "page");
  await tabbar.dispatchEvent("pointercancel", { pointerType: "touch", pointerId: 8 });
  await expect(tab("Compartidos")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".page-title")).toHaveText("Gastos compartidos");
  // Un toque normal sigue andando
  await tab("Movimientos").tap();
  await expect(page.locator(".page-title")).toHaveText("Movimientos");
  expect(errors).toEqual([]);
  await context.close();
});

test("el logo nuevo: arriba con el nombre dibujado, y en el saldo se llena con lo que te queda", async ({
  context,
}) => {
  const { page } = await open(context, new Map());
  await expect(page.locator(".brand")).toHaveAccessibleName("Numo: ir al inicio");
  await expect(page.locator(".brand svg .brand__word")).toHaveCount(1);
  const mark = page.locator(".balance__mark");
  await expect(mark).toBeVisible();
  // Con los datos de ejemplo te queda una parte: el trazo se llena en proporción
  const left = await app(page, n => {
    const key = n.Dates.monthKey(0);
    const earned = n.Finance.earnedInMonth(key);
    return Math.round(((earned - n.Finance.spentInMonth(key)) / earned) * 100);
  });
  await expect(mark).toHaveAttribute("style", `--left: ${Math.max(0, Math.min(100, left))}`);
  // Sin ingresos se ve el logo entero; si gastaste de más, el trazo queda vacío
  expect(await app(page, n => String(n.Views.balanceMark(100)))).toContain("--left: 100");
  expect(await app(page, n => String(n.Views.balanceMark(-40)))).toContain("--left: 0");
  // El logo de la tarjeta no tapa el saldo
  const [m, v] = await Promise.all([mark.boundingBox(), page.locator(".balance__value").boundingBox()]);
  expect(m.y + m.height).toBeLessThanOrEqual(v.y + 4);
});

test("aviso del logo nuevo: lo ve quien ya usaba Numo, una sola vez, con lo que tiene que hacer según el celular", async ({
  context,
}) => {
  const { page } = await open(context, new Map());
  // Con solo los datos de ejemplo (alguien que recién llega) no aparece
  await expect(page.getByText("Numo estrena logo")).toHaveCount(0);
  await addExpense(page, { description: "Café", amount: "2500" });
  await app(page, n => n.Router.go("inicio"));
  const news = page.locator(".banner--news");
  await expect(news).toContainText("Numo estrena logo");
  await news.getByRole("button", { name: "Entendido" }).click();
  await expect(news).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".page-title")).toHaveText("Inicio");
  await expect(page.locator(".banner--news")).toHaveCount(0);
  // Qué se le dice a cada uno
  const tip = (device, account) => app(page, (n, [d, a]) => n.Views.logoNewsTip(d, a), [device, account]);
  expect(await tip({ ios: true, installed: true }, true)).toContain("volvé a agregarlo desde Safari");
  expect(await tip({ ios: true, installed: true }, false)).toContain("creá tu cuenta");
  expect(await tip({ android: true, installed: true }, true)).toContain("se cambia solo");
  expect(await tip({ ios: true, installed: false }, true)).toBe("");
});

test("en la dirección vieja sale primero el aviso de la mudanza, y el del logo recién después", async ({ context }) => {
  const { page } = await open(context, new Map());
  await addExpense(page, { description: "Café", amount: "2500" });
  // Simula estar en numo-finanzas.netlify.app
  await app(page, n => {
    n.Move.isOldHome = () => true;
    n.Router.go("inicio");
    n.App.render();
  });
  await expect(page.getByText("Numo se mudó a numo.net.ar")).toBeVisible();
  await expect(page.locator(".banner--news")).toHaveCount(0);
  // En la dirección nueva ya no hay mudanza: aparece el del logo
  await app(page, n => {
    n.Move.isOldHome = () => false;
    n.App.render();
  });
  await expect(page.getByText("Numo se mudó a numo.net.ar")).toHaveCount(0);
  await expect(page.locator(".banner--news")).toContainText("Numo estrena logo");
});

test("cambia al tema claro desde Ajustes y lo recuerda", async ({ context }) => {
  const { page } = await open(context, new Map());
  await app(page, n => n.Router.go("ajustes"));
  await page.selectOption("#set-theme", "light");
  await expect(page.locator("html")).toHaveAttribute("data-numo-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-numo-theme", "light");
});

test("deslizar un gasto para borrarlo pregunta antes de eliminarlo", async ({ context }) => {
  const { page } = await open(context, new Map());
  await addExpense(page, { amount: "5000", description: "Kiosco" });
  await app(page, n => n.Router.go("movimientos"));
  const row = page.getByRole("button", { name: /Kiosco/ }).first();
  const swipeLeft = async () => {
    const box = await row.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width - 20, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 80, y, { steps: 4 });
    await page.mouse.move(box.x + box.width - 160, y, { steps: 4 });
    await page.mouse.up();
  };
  const count = () => app(page, n => n.Store.state.expenses.filter(e => e.description === "Kiosco").length);

  await swipeLeft();
  await expect(page.getByRole("heading", { name: "¿Eliminar este gasto?" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();
  expect(await count()).toBe(1);

  await swipeLeft();
  await page.getByRole("button", { name: "Eliminar", exact: true }).click();
  expect(await count()).toBe(0);
});

test("un gasto en dólares no suma el impuesto de la tarjeta salvo que elijas pagar con tarjeta", async ({
  context,
}) => {
  const { page } = await open(context, new Map());
  await app(page, n => n.Forms.expense());
  await page.selectOption('select[name="currency"]', "USD");
  const tax = page.locator('input[name="cardTax"]');
  await expect(tax).toBeVisible();
  await expect(tax).not.toBeChecked();
  await page.getByText("Más opciones").click();
  const method = page.locator('select[name="paymentMethod"]');
  await expect(method.locator("option")).toContainText(["Efectivo", "Tarjeta de crédito", "Billetera virtual"]);
  await method.selectOption("Tarjeta de crédito");
  await expect(tax).toBeChecked();
  await method.selectOption("Efectivo");
  await expect(tax).not.toBeChecked();
});

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";

/** Abre Próximos pagos con una suscripción, haciéndose pasar por el celular que se indique. */
async function openPagos(browser, userAgent) {
  const context = await browser.newContext({ userAgent });
  const { page, errors } = await open(context, new Map());
  await app(page, n =>
    n.Store.commit(state => {
      state.subscriptions.push(
        n.Schema.subscription(
          {
            id: "s-cal",
            name: "Spotify",
            amount: 4500,
            currency: "ARS",
            frequency: "mensual",
            nextDate: n.Dates.today(),
          },
          { ids: new Set(state.categories.map(c => c.id)), fallback: n.Finance.defaultCategoryId() },
        ),
      );
    }),
  );
  await app(page, n => n.Router.go("pagos"));
  return {
    context,
    page,
    errors,
    button: page.locator('[data-id="s-cal"]').filter({ hasText: "Agregar al calendario" }),
  };
}

test("en el iPhone, agregar al calendario baja un .ics para Calendario de Apple", async ({ browser }) => {
  const { context, page, errors, button } = await openPagos(browser, IPHONE);
  await expect(button).toHaveCount(1);
  const download = page.waitForEvent("download");
  await button.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("spotify.ics");
  const text = await (await file.createReadStream()).toArray().then(c => Buffer.concat(c).toString("utf8"));
  expect(text).toContain("SUMMARY:Pago de Spotify");
  await expect(page.locator('[data-id="s-cal"]').filter({ hasText: "Agregado" })).toHaveCount(1);
  expect(errors).toEqual([]);
  await context.close();
});

test("en Android, agregar al calendario abre Google Calendar", async ({ browser }) => {
  const { context, button } = await openPagos(browser, ANDROID);
  await expect(button).toHaveAttribute("href", /^https:\/\/calendar\.google\.com\/calendar\/render\?.*Spotify/);
  await context.close();
});

test("importa una planilla de Excel propia, se puede deshacer y no duplica al reimportar", async ({ context }) => {
  const { page, errors } = await open(context, new Map());
  const file = "tests/fixtures/planilla-libreoffice.xlsx";
  const count = () => app(page, n => [n.Store.state.expenses.length, n.Store.state.incomes.length]);
  const [expenses0, incomes0] = await count();

  await app(page, n => n.Router.go("datos"));
  await page.locator("#import-file").setInputFiles(file);
  const modal = page.locator("#modal");
  await expect(modal.getByRole("heading", { name: "Importar desde Excel" })).toBeVisible();
  await expect(modal.locator('select[name="col-date"]')).toHaveValue("Fecha");
  await expect(modal.locator('select[name="col-amount"]')).toHaveValue("Importe");
  await expect(modal.locator("[data-import-preview]")).toContainText("7 gastos y 2 ingresos");

  // Solo la primera hoja
  await modal.getByLabel("Caja 2025").uncheck();
  await expect(modal.locator("[data-import-preview]")).toContainText("5 gastos y 0 ingresos");
  await modal.getByLabel("Caja 2025").check();
  await modal.getByRole("button", { name: "Importar 9" }).click();
  await expect(modal).not.toBeVisible();
  expect(await count()).toEqual([expenses0 + 7, incomes0 + 2]);
  expect(await app(page, n => n.Store.state.categories.some(c => c.name === "Salidas"))).toBe(true);

  // Deshacer
  await page.locator(".toast").getByRole("button", { name: "Deshacer" }).click();
  await expect.poll(count).toEqual([expenses0, incomes0]);

  // Importar dos veces: la segunda no repite nada
  await page.locator("#import-file").setInputFiles(file);
  await modal.getByRole("button", { name: "Importar 9" }).click();
  await page.locator("#import-file").setInputFiles(file);
  await expect(modal.locator("[data-import-preview]")).toContainText("9 ya estaban cargadas");
  await expect(modal.locator('button[type="submit"]')).toBeDisabled();
  expect(errors).toEqual([]);
});

test("un CSV propio también abre el asistente de importación", async ({ context }) => {
  const { page } = await open(context, new Map());
  await app(page, n => n.Router.go("datos"));
  await page.locator("#import-file").setInputFiles({
    name: "banco.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Fecha;Descripción;Monto\n01/03/2024;Sueldo;1.000.000\n02/03/2024;Luz;-25.000,50\n"),
  });
  const preview = page.locator("[data-import-preview]");
  await expect(preview).toContainText("1 gasto y 1 ingreso");
  await expect(preview).toContainText("Los montos negativos entran como gastos");
});

test("exporta a Excel eligiendo período y qué incluir, y baja la copia de seguridad", async ({ context }) => {
  const { page, errors } = await open(context, new Map());
  await app(page, n => n.Store.commit(s => n.Demo.add(s)));
  await app(page, n => n.Router.go("datos"));

  // Planilla de Excel
  await page.getByRole("button", { name: /Planilla de Excel/ }).click();
  const modal = page.locator("#modal");
  await expect(modal.getByRole("heading", { name: "Exportar a Excel" })).toBeVisible();
  await expect(modal.locator('input[name="period"][value="year"]')).toBeChecked();
  const summary = modal.locator("[data-summary]");
  await expect(summary).toContainText(/numo-\d{4}-01-01-a-\d{4}-\d{2}-\d{2}\.xlsx/);
  await expect(summary).toContainText("Hojas: Resumen por mes, Gastos");

  await modal.getByRole("radio", { name: "Todo" }).check();
  await expect(summary).toContainText(/numo-\d{4}-\d{2}-\d{2}\.xlsx/);
  await modal.getByLabel("Cuotas").uncheck();
  await expect(summary).not.toContainText("Cuotas");

  // Fechas a mano, mal elegidas: no deja descargar
  await modal.getByRole("radio", { name: "Elegir fechas" }).check();
  await modal.locator('input[name="from"]').fill("2030-01-01");
  await expect(summary).toContainText("tiene que ser anterior");
  await expect(modal.locator('button[type="submit"]')).toBeDisabled();
  await modal.getByRole("radio", { name: "Todo" }).check();

  const download = page.waitForEvent("download");
  await modal.getByRole("button", { name: "Descargar" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^numo-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const bytes = Buffer.concat(await (await file.createReadStream()).toArray());
  expect(bytes.subarray(0, 2).toString()).toBe("PK");
  const text = bytes.toString("utf8");
  for (const sheet of ["Resumen", "Gastos", "Ingresos", "Suscripciones"]) expect(text).toContain(`name="${sheet}"`);
  expect(text).not.toContain('name="Cuotas"');
  if (process.env.NUMO_SAVE_EXPORT) await file.saveAs(process.env.NUMO_SAVE_EXPORT);
  await expect(page.locator(".toast")).toContainText("Se descargó");

  // Copia de seguridad
  await page.getByRole("button", { name: /Copia de seguridad/ }).click();
  await expect(modal).toContainText(/numo-copia-\d{4}-\d{2}-\d{2}\.json/);
  await expect(modal).toContainText("Todavía no bajaste ninguna copia");
  const backup = page.waitForEvent("download");
  await modal.getByRole("button", { name: "Descargar copia" }).click();
  const json = JSON.parse(Buffer.concat(await (await (await backup).createReadStream()).toArray()).toString("utf8"));
  expect(json.expenses.length).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: /Copia de seguridad/ })).toContainText("Última: hoy");
  expect(errors).toEqual([]);
});

test("trae sola la inflación del INDEC y la muestra como oficial", async ({ context }) => {
  const { page, errors } = await open(context, new Map());
  await expect.poll(() => app(page, n => n.Store.state.settings.ipcOfficial["2030-02"])).toBe(3.1);
  expect(await app(page, n => n.Inflation.rate("2030-01"))).toBe(2.5);
  await app(page, n => n.Router.go("inflacion"));
  await expect(page.getByText("Los datos se actualizan solos desde el INDEC")).toBeVisible();
  expect(errors).toEqual([]);
});

test("programa un aumento de un ingreso fijo para los próximos cobros", async ({ context }) => {
  const { page, errors } = await open(context, new Map());
  await app(page, n =>
    n.Store.commit(state => {
      state.incomes.push(
        n.Schema.income({
          id: "fijo",
          description: "Mensualidad",
          amount: 100000,
          currency: "ARS",
          date: n.Dates.addMonths(n.Dates.today(), -2, 1),
          sourceId: "sueldo",
          recurring: true,
        }),
      );
      n.Finance.settle();
    }),
  );
  const generated = await app(page, n => n.Store.state.incomes.filter(i => i.templateId === "fijo").length);
  expect(generated).toBe(2);

  // Desde un cobro automático se llega al ingreso fijo
  await app(page, n => n.Forms.income(n.Store.state.incomes.find(i => i.templateId === "fijo").id));
  const modal = page.locator("#modal");
  await modal.getByRole("button", { name: "Cambiar el monto de los próximos meses" }).click();
  await expect(modal.getByRole("heading", { name: "Editar ingreso" })).toBeVisible();

  await modal.getByLabel("Me lo van a aumentar").check();
  await modal.getByRole("button", { name: "+10%" }).click();
  await expect(modal.locator('input[name="raiseAmount"]')).toHaveValue("110000");
  await expect(modal.locator("[data-raise-hint]")).toContainText("(+10%)");
  await modal.locator('button[type="submit"]').click();
  await expect(modal).not.toBeVisible();
  await expect(page.locator(".toast")).toContainText("vas a cobrar $ 110.000");

  const t = await app(page, n => {
    const t = n.Store.state.incomes.find(i => i.id === "fijo");
    return { raises: t.raises, amount: t.amount, next: n.Finance.nextRecurringDate(t, n.Store.state.incomes) };
  });
  expect(t.amount).toBe(100000);
  expect(t.raises).toEqual([{ from: t.next, amount: 110000 }]);

  // Desmarcar quita el aumento pendiente
  await app(page, n => n.Forms.income("fijo"));
  await expect(modal.getByLabel("Me lo van a aumentar")).toBeChecked();
  await modal.getByLabel("Me lo van a aumentar").uncheck();
  await modal.locator('button[type="submit"]').click();
  expect(await app(page, n => n.Store.state.incomes.find(i => i.id === "fijo").raises)).toBeUndefined();
  expect(errors).toEqual([]);
});

test("suscripciones y cuotas: el tilde de tarjeta sigue al método de pago, y se puede escribir uno propio", async ({
  context,
}) => {
  const { page, errors } = await open(context, new Map());
  const modal = page.locator("#modal");
  const tax = modal.locator('input[name="cardTax"]');
  const method = modal.locator('select[name="paymentMethod"]');

  // Suscripción nueva en dólares: arranca sin marcar
  await app(page, n => n.Forms.subscription());
  await modal.locator('input[name="name"]').fill("Hosting");
  await modal.locator('input[name="amount"]').fill("10");
  await modal.locator('select[name="currency"]').selectOption("USD");
  await expect(tax).not.toBeChecked();
  await modal.getByText("Más opciones").click();
  await method.selectOption("Tarjeta de débito");
  await expect(tax).toBeChecked();
  await method.selectOption("Efectivo");
  await expect(tax).not.toBeChecked();

  // "Otro": aparece el campo y se guarda lo escrito
  const other = modal.locator('input[name="paymentMethodOther"]');
  await expect(other).toBeHidden();
  await method.selectOption({ label: "Otro…" });
  await expect(other).toBeVisible();
  // Con "Otro" el tilde no se adivina por el texto: arranca sin marcar aunque diga "tarjeta"
  await expect(tax).not.toBeChecked();
  await other.fill("Tarjeta Visa");
  await expect(tax).not.toBeChecked();
  await other.fill("Ualá");
  await modal.locator('button[type="submit"]').click();
  await expect(modal).not.toBeVisible();
  const sub = await app(page, n => n.Store.state.subscriptions.find(s => s.name === "Hosting"));
  expect(sub.paymentMethod).toBe("Ualá");
  expect(sub.cardTax).toBeUndefined();

  // El método propio queda en la lista la próxima vez
  await app(page, n => n.Forms.subscription());
  await modal.getByText("Más opciones").click();
  await expect(method.locator("option", { hasText: "Ualá" })).toHaveCount(1);
  await modal.getByRole("button", { name: "Cancelar" }).click();

  // Se puede quitar desde Ajustes: sale de la lista y la suscripción que lo usa queda igual
  await app(page, n => n.Router.go("ajustes"));
  await page.getByRole("button", { name: "Quitar Ualá de la lista" }).click();
  await expect(page.getByRole("button", { name: "Quitar Ualá de la lista" })).toHaveCount(0);
  expect(await app(page, n => n.Store.state.settings.paymentMethods)).toEqual([]);
  expect(await app(page, n => n.Store.state.subscriptions.find(s => s.name === "Hosting").paymentMethod)).toBe("Ualá");
  await app(page, n => n.Forms.subscription());
  await modal.getByText("Más opciones").click();
  await expect(method.locator("option", { hasText: "Ualá" })).toHaveCount(0);
  await modal.getByRole("button", { name: "Cancelar" }).click();

  // Cuota nueva: viene con tarjeta de crédito, así que arranca marcado
  await app(page, n => n.Forms.installment());
  await modal.locator('select[name="currency"]').selectOption("USD");
  await expect(method).toHaveValue("Tarjeta de crédito");
  await expect(tax).toBeChecked();
  expect(errors).toEqual([]);
});

test("gastos compartidos en varias monedas: cada gasto en su moneda, saldos por moneda y saldar en una", async ({
  context,
}) => {
  const { page, errors } = await open(context, new Map());
  const modal = page.locator("#modal");
  await app(page, n => n.Router.go("compartidos"));
  await page.getByRole("button", { name: "Nuevo" }).click();
  await page.fill('input[name="name"]', "Viaje a Brasil");
  await page.fill('input[name="member-new"]', "Mateo");
  await page.fill('input[name="more"]', "Sofía");
  await modal.locator('button[type="submit"]').click();

  // Gasto en dólares: queda en dólares, no se pide ni se busca cotización
  await page.fill('input[name="description"]', "Hotel");
  await page.fill('input[name="amount"]', "80");
  await modal.locator('select[name="currency"]').selectOption("USD");
  await expect(modal.locator('input[name="rate"]')).toHaveCount(0);
  // Con una sola persona que pagó, no aparecen los montos de "Pagaron varios"
  await expect(modal.locator('input[name="paid-m1"]')).toBeHidden();
  await modal.locator('button[type="submit"]').click();
  await expect(modal).not.toBeVisible();

  // Gasto en pesos que pagó Sofía
  await page.locator('[data-action="add-shared-item"]').click();
  await page.fill('input[name="description"]', "Súper");
  await page.fill('input[name="amount"]', "24000");
  await modal.locator('select[name="paidBy"]').selectOption({ label: "Sofía" });
  await modal.locator('button[type="submit"]').click();
  await expect(modal).not.toBeVisible();

  const item = await app(page, n =>
    n.Store.state.shared.find(g => g.name === "Viaje a Brasil").items.find(i => i.description === "Hotel"),
  );
  expect(item).toMatchObject({ amount: 80, currency: "USD", rate: 0, rateSource: "" });
  await expect(page.getByRole("button", { name: /Hotel/ })).toContainText("US$");
  await expect(page.getByRole("button", { name: /Hotel/ })).not.toContainText("1 USD =");

  // Saldos separados por moneda
  await expect(page.getByText("Sofía → Mateo")).toBeVisible();
  await expect(page.getByText("Mateo → Sofía")).toBeVisible();
  await expect(page.locator(".mini-list")).toContainText(/Te deben US\$\s?40 y debés \$\s?12\.000/);

  // Pasar todo a pesos y saldar
  await page.getByRole("button", { name: "Pasar todo a una moneda" }).click();
  await expect(modal.locator('input[data-cur="USD"]')).toHaveValue("1665,4");
  await modal.locator('input[data-cur="USD"]').fill("1650");
  await expect(modal.locator("[data-convert-preview]")).toContainText(/Sofía → Mateo\s*\$\s?54\.000/);
  await modal.getByRole("button", { name: "Saldar así" }).click();
  await expect(page.locator(".card__head .badge")).toHaveText("Al día");
  await expect(page.getByText("Todo pasado a ARS")).toBeVisible();
  expect(await app(page, n => n.Shared.isSettled(n.Store.state.shared.find(g => g.name === "Viaje a Brasil")))).toBe(
    true,
  );
  // El gasto sigue en dólares: lo que se pasó a pesos fueron los saldos, no el gasto
  expect(
    await app(page, n =>
      n.Store.state.shared.find(g => g.name === "Viaje a Brasil").items.find(i => i.description === "Hotel"),
    ),
  ).toMatchObject({ amount: 80, currency: "USD", rate: 0 });
  expect(errors).toEqual([]);
});

test("datos para cobrar: lo guardado como Mercado Pago, Venmo y Zelle aparece en los campos nuevos", async ({
  context,
}) => {
  const { page, errors } = await open(context, new Map());
  const modal = page.locator("#modal");
  // Un grupo guardado antes del cambio, con las claves de siempre (mp, venmo, zelle)
  await app(page, n => {
    n.Store.commit(state => {
      state.shared.push(
        n.Schema.sharedEvent({
          id: "g-pay",
          name: "Cena",
          currency: "ARS",
          members: [
            { id: "m1", name: "Yo", pay: { mp: "mateo.c.mp", venmo: "@mateo", zelle: "mateo@mail.com" } },
            { id: "m2", name: "Ana", pay: { mp: "0000003100012345678901" } },
          ],
          items: [
            {
              id: "i1",
              description: "Pizza",
              amount: 20000,
              payers: [{ m: "m2", amount: 20000 }],
              split: { mode: "equal", among: ["m1", "m2"] },
            },
          ],
          payments: [],
        }),
      );
    });
    n.UIState.sharedId = "g-pay";
    n.Router.go("compartido");
  });

  // Tus datos: el título habla de vos y cada dato viejo está en su campo nuevo, en este orden
  await page.getByRole("button", { name: "Yo (vos)" }).click();
  await expect(modal.locator(".modal__title")).toHaveText("Tus datos para cobrar");
  const labels = await modal.locator(".field > span:first-child").allTextContents();
  expect(labels).toEqual(["Alias, CBU o CVU", "PayPal o usuario de Venmo", "Mail o celular"]);
  await expect(modal.getByLabel("Alias, CBU o CVU")).toHaveValue("mateo.c.mp");
  await expect(modal.getByLabel("PayPal o usuario de Venmo")).toHaveValue("@mateo");
  await expect(modal.getByLabel("Mail o celular")).toHaveValue("mateo@mail.com");
  await expect(modal.getByLabel("Alias, CBU o CVU")).toHaveAttribute("placeholder", "nombre.apellido.mp o 22 dígitos");
  await expect(modal.getByLabel("PayPal o usuario de Venmo")).toHaveAttribute(
    "placeholder",
    "@usuario o mail de PayPal",
  );
  await expect(modal.getByLabel("Mail o celular")).toHaveAttribute("placeholder", "mail o +54 9 11 …");
  // Guardar sin tocar nada no pierde nada; borrar uno lo saca
  await modal.getByLabel("PayPal o usuario de Venmo").fill("");
  await modal.locator('button[type="submit"]').click();
  await expect(page.locator(".toast")).toContainText("Guardaste tus datos para cobrar");
  expect(await app(page, n => n.Shared.find("g-pay").members[0].pay)).toEqual({
    mp: "mateo.c.mp",
    zelle: "mateo@mail.com",
  });

  // Los de otra persona siguen diciendo su nombre
  await page.getByRole("button", { name: "Ana", exact: true }).click();
  await expect(modal.locator(".modal__title")).toHaveText("Datos para pagarle a Ana");
  await expect(modal.getByLabel("Alias, CBU o CVU")).toHaveValue("0000003100012345678901");
  await modal.getByRole("button", { name: "Cancelar" }).click();

  // Al saldar: se ve solo lo que Ana cargó, con el nombre nuevo y su botón de copiar
  const row = page.locator(".item", { hasText: "Yo → Ana" });
  await expect(row).toContainText("Alias, CBU o CVU");
  await expect(row).toContainText("0000003100012345678901");
  await expect(row).not.toContainText("Mail o celular");
  await expect(row).not.toContainText("Mercado Pago");
  await expect(row.getByRole("button", { name: "Copiar Alias, CBU o CVU de Ana" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("dividir por porcentajes con propina, varios pagadores, datos para pagar y pago parcial", async ({ context }) => {
  const { page, errors } = await open(context, new Map());
  const modal = page.locator("#modal");
  await app(page, n => {
    n.Store.commit(state => {
      state.shared.push(
        n.Schema.sharedEvent({
          id: "g3",
          name: "Cumple",
          currency: "ARS",
          members: [
            { id: "m1", name: "Yo" },
            { id: "m2", name: "Ana" },
            { id: "m3", name: "Leo" },
          ],
          items: [],
          payments: [],
        }),
      );
    });
    n.UIState.sharedId = "g3";
    n.Router.go("compartido");
  });

  // Datos para pagarle a Ana
  await page.getByRole("button", { name: "Ana", exact: true }).click();
  await modal.locator('input[name="mp"]').fill("ana.lopez.mp");
  await modal.locator('button[type="submit"]').click();

  // Gasto por porcentajes, con propina del 10%, que pagaron entre Ana y Leo
  await page.locator('[data-action="add-shared-item"]').click();
  await modal.locator('input[name="description"]').fill("Restaurante");
  await modal.locator('input[name="amount"]').fill("10000");
  await modal.getByText("Propina e impuestos", { exact: true }).click();
  await modal.locator('input[name="tip"]').fill("10");
  await modal.getByRole("radio", { name: "Porcentajes" }).check();
  await modal.locator('input[name="value-m1"]').fill("50");
  await modal.locator('input[name="value-m2"]').fill("30");
  await expect(modal.locator("[data-split-status]")).toContainText("Faltan 20%");
  await modal.locator('input[name="value-m3"]').fill("20");
  await expect(modal.locator("[data-split-status]")).toContainText(/Total con propina e impuestos: \$\s?11\.000/);
  await expect(modal.locator('[data-share="m1"]')).toContainText(/\$\s?5\.500/);
  await modal.getByRole("button", { name: "Pagaron varios" }).click();
  await modal.locator('input[name="paid-m2"]').fill("6000");
  await expect(modal.locator("[data-payer-status]")).toContainText(/Faltan \$\s?5\.000/);
  // No se puede guardar mientras no cierre
  await modal.locator('button[type="submit"]').click();
  await expect(modal.locator("[data-item-error]")).toContainText("no llega al total");
  await modal.locator('input[name="paid-m3"]').fill("5000");
  await modal.locator('button[type="submit"]').click();
  await expect(modal).not.toBeVisible();

  const it = await app(page, n => n.Store.state.shared.find(g => g.id === "g3").items[0]);
  expect(it).toMatchObject({ amount: 10000, tip: 10, split: { mode: "percent", values: { m1: 50, m2: 30, m3: 20 } } });
  expect(it.payers).toEqual([
    { m: "m2", amount: 6000 },
    { m: "m3", amount: 5000 },
  ]);

  // Yo le debo a Ana: se ven sus datos para copiar, y se registra un pago parcial
  const row = page.locator(".item", { hasText: "Yo → Ana" });
  await expect(row).toContainText("ana.lopez.mp");
  await expect(row.getByRole("button", { name: /Copiar Alias, CBU o CVU de Ana/ })).toBeVisible();
  await row.getByRole("button", { name: "Registrar pago" }).click();
  await expect(modal.locator('input[name="amount"]')).not.toHaveValue("");
  await modal.locator('input[name="amount"]').fill("2000");
  await modal.locator('button[type="submit"]').click();
  await expect(page.getByText("Pagos registrados")).toBeVisible();
  const left = await app(page, n => n.Shared.transfers(n.Store.state.shared.find(g => g.id === "g3")));
  // Total $ 11.000: a mí me tocan $ 5.500; Ana puso 6.000 y le tocan 3.300 → le debía 2.700, pagué 2.000
  expect(left.find(t => t.from === "m1" && t.to === "m2").amount).toBe(700);
  expect(left.find(t => t.from === "m1" && t.to === "m3").amount).toBe(2800);
  expect(errors).toEqual([]);
});

test("tu parte de un gasto compartido entra sola a tus gastos, y «Pasar a automático» se puede deshacer", async ({
  context,
}) => {
  const { page, errors } = await open(context, new Map());
  const modal = page.locator("#modal");
  const mine = () =>
    app(page, n => n.Store.state.expenses.filter(e => e.shared?.group === "auto").map(e => [e.description, e.amount]));
  await app(page, n => {
    n.Store.commit(state => {
      state.shared.push(
        n.Schema.sharedEvent({
          id: "auto",
          name: "Asado",
          personal: "auto",
          currency: "ARS",
          members: [
            { id: "m1", name: "Yo" },
            { id: "m2", name: "Ana" },
          ],
          items: [],
          payments: [],
        }),
      );
    });
    n.UIState.sharedId = "auto";
    n.Router.go("compartido");
  });
  await page.locator('[data-action="add-shared-item"]').click();
  await modal.locator('input[name="description"]').fill("Carne");
  await modal.locator('input[name="amount"]').fill("40000");
  await modal.locator('button[type="submit"]').click();
  await expect(page.getByText(/Tu parte entra sola en tus gastos: 1 gasto/)).toBeVisible();
  expect(await mine()).toEqual([["Carne · Asado", 20000]]);

  // Aparece en Movimientos como "Compartido" y no se borra deslizando ni desde el formulario
  await app(page, n => n.Router.go("movimientos"));
  await expect(page.locator(".item", { hasText: "Carne · Asado" }).locator(".badge")).toHaveText("Compartido");
  await app(page, n => n.Forms.expense(n.Store.state.expenses.find(e => e.shared?.group === "auto").id));
  await expect(modal.locator('input[name="amount"]')).toBeDisabled();
  await expect(modal.getByRole("button", { name: "Eliminar" })).toHaveCount(0);
  await modal.getByRole("button", { name: "Cancelar" }).click();

  // Si se edita el gasto del grupo, el tuyo se actualiza; si se borra, se borra
  await app(page, n => n.Forms.sharedItem("auto", n.Store.state.shared.find(g => g.id === "auto").items[0].id));
  await modal.locator('input[name="amount"]').fill("50000");
  await modal.locator('button[type="submit"]').click();
  expect(await mine()).toEqual([["Carne · Asado", 25000]]);
  await app(page, n => n.Forms.sharedItem("auto", n.Store.state.shared.find(g => g.id === "auto").items[0].id));
  await modal.getByRole("button", { name: "Eliminar" }).click();
  expect(await mine()).toEqual([]);

  // Un grupo con "mi parte" anotada a mano queda apagado y ofrece pasar a automático
  await app(page, n => {
    n.Store.commit(state => {
      state.expenses.push(
        n.Schema.expense(
          {
            id: "manual",
            description: "Cena (mi parte)",
            amount: 7000,
            currency: "ARS",
            date: n.Dates.today(),
            categoryId: "comida",
          },
          { ids: new Set(state.categories.map(c => c.id)), fallback: "otros" },
        ),
      );
      state.shared.push(
        n.Schema.sharedEvent({
          id: "viejo",
          name: "Cena",
          expenseId: "manual",
          people: ["Yo", "Leo"],
          items: [{ description: "Pizza", amount: 14000, paidBy: 1, among: [0, 1] }],
        }),
      );
      n.Finance.settle();
    });
    n.UIState.sharedId = "viejo";
    n.Router.go("compartido");
  });
  expect(await app(page, n => n.Store.state.shared.find(g => g.id === "viejo").personal)).toBe("off");
  expect(await app(page, n => n.Store.state.expenses.some(e => e.shared?.group === "viejo"))).toBe(false);
  await page.getByRole("button", { name: "Pasar a automático" }).click();
  await expect(modal).toContainText("Se borra el gasto que anotaste a mano");
  await modal.getByRole("button", { name: "Pasar a automático" }).click();
  const after = await app(page, n =>
    n.Store.state.expenses.filter(e => e.id === "manual" || e.shared?.group === "viejo").map(e => [e.id, e.amount]),
  );
  expect(after).toEqual([[expect.stringMatching(/^sh-viejo-/), 7000]]);
  // Deshacer vuelve al gasto anotado a mano
  await page.locator(".toast").getByRole("button", { name: "Deshacer" }).click();
  await expect
    .poll(() =>
      app(page, n =>
        n.Store.state.expenses.filter(e => e.id === "manual" || e.shared?.group === "viejo").map(e => e.id),
      ),
    )
    .toEqual(["manual"]);
  expect(errors).toEqual([]);
});

test("Metas y Topes van separados en Más, y una meta en dólares suma lo ahorrado en pesos y en dólares", async ({
  context,
}) => {
  const { page, errors } = await open(context, new Map());
  await app(page, n =>
    n.Store.commit(s => {
      s.settings.dolar = { ...s.settings.dolar, source: "manual" };
      s.settings.rates.ARS = 1000;
      s.goals = [];
    }),
  );
  await page.locator(".nav--tabbar").getByRole("link", { name: "Más" }).click();
  const tools = page.locator(".menu-group", { hasText: "Herramientas" }).locator(".item__title > span:first-child");
  await expect(tools).toHaveText(["Próximos pagos", "Metas", "Topes", "Cuotas", "Informes", "Inflación"]);

  // Topes, solo
  await page.getByRole("link", { name: /^Topes/ }).click();
  await expect(page.locator(".page-title")).toHaveText("Topes");
  await expect(page.locator("[data-budget]").first()).toBeVisible();
  await expect(page.getByText("Metas de ahorro")).toHaveCount(0);

  // Metas: una en dólares con plata en las dos monedas
  await page.locator(".back-link").click();
  await page.getByRole("link", { name: /^Metas/ }).click();
  await expect(page.locator(".page-title")).toHaveText("Metas");
  await expect(page.locator("[data-budget]")).toHaveCount(0);
  await page.getByRole("button", { name: "Nueva meta" }).click();
  const modal = page.locator("dialog[open]");
  await modal.locator('input[name="name"]').fill("Viaje");
  await modal.locator('input[name="target"]').fill("2.000");
  await modal.locator('select[name="currency"]').selectOption("USD");
  await modal.locator('input[name="saved"]').fill("300.000");
  await modal.locator('input[name="savedUsd"]').fill("200");
  await modal.getByRole("button", { name: "Guardar" }).click();
  const goal = await app(page, n => n.Store.state.goals[0]);
  expect(goal).toMatchObject({ name: "Viaje", target: 2000, currency: "USD", saved: 300000, savedUsd: 200 });
  const card = page.locator("li.card", { hasText: "Viaje" });
  await expect(card).toContainText("US$ 500 de US$ 2.000 · 25%");
  await expect(card.locator(".goal-parts")).toContainText("$ 300.000 + US$ 200");

  // Sumar ahorro en dólares
  await card.getByRole("button", { name: "Sumar ahorro" }).click();
  await modal.locator('input[name="amount"]').fill("1500");
  await modal.locator('select[name="currency"]').selectOption("USD");
  await modal.getByRole("button", { name: "Sumar" }).click();
  await expect(page.getByText("¡Llegaste a la meta “Viaje”!")).toBeVisible();
  expect(await app(page, n => n.Store.state.goals[0].savedUsd)).toBe(1700);
  await expect(card).toContainText("Cumplida");

  // La dirección vieja lleva a Metas
  await page.evaluate(() => {
    location.hash = "#/inicio";
  });
  await page.evaluate(() => {
    location.hash = "#/planear";
  });
  await expect(page.locator(".page-title")).toHaveText("Metas");
  expect(errors).toEqual([]);
});

test("un grupo donde tu parte no entra en tus gastos ofrece sumarla desde el grupo, sin pasar por Editar", async ({
  context,
}) => {
  const { page, errors } = await open(context, new Map());
  const modal = page.locator("#modal");
  await app(page, n => {
    n.Store.commit(state => {
      state.shared.push(
        n.Schema.sharedEvent({
          id: "apagado",
          name: "Viaje",
          personal: "off",
          currency: "ARS",
          members: [
            { id: "m1", name: "Yo" },
            { id: "m2", name: "Feli" },
          ],
          items: [
            {
              id: "i1",
              description: "Nafta",
              amount: 30000,
              date: n.Dates.today(),
              payers: [{ m: "m2", amount: 30000 }],
              split: { mode: "equal", among: ["m1", "m2"] },
            },
          ],
          payments: [],
        }),
      );
    });
    n.UIState.sharedId = "apagado";
    n.Router.go("compartido");
  });
  await expect(page.getByText("Tu parte de este grupo no entra en tus gastos")).toBeVisible();
  await expect(page.getByText(/en Editar/)).toHaveCount(0);
  await page.getByRole("button", { name: "Sumar mi parte a mis gastos" }).click();
  await expect(modal.locator(".modal__title")).toHaveText("Sumar mi parte a mis gastos");
  await modal.getByRole("button", { name: "Sumar" }).click();
  await expect(page.getByText(/Tu parte entra sola en tus gastos: 1 gasto/)).toBeVisible();
  // Entra en Inicio, en lo gastado este mes
  expect(
    await app(page, n => n.Store.state.expenses.filter(e => e.shared?.group === "apagado").map(e => e.amount)),
  ).toEqual([15000]);
  await app(page, n => n.Router.go("movimientos"));
  await expect(page.locator(".item", { hasText: "Nafta · Viaje" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("un grupo que quedó a mano sigue abierto: se le pueden agregar gastos y no se apaga en la lista", async ({
  context,
}) => {
  const { page, errors } = await open(context, new Map());
  const modal = page.locator("#modal");
  await app(page, n => {
    n.Store.commit(state => {
      state.shared = [
        n.Schema.sharedEvent({
          id: "depto",
          name: "Depto",
          currency: "ARS",
          date: "2026-10-01",
          members: [
            { id: "m1", name: "Yo" },
            { id: "m2", name: "Ana" },
          ],
          items: [
            {
              id: "luz",
              description: "Luz",
              amount: 10000,
              date: n.Dates.today(),
              payers: [{ m: "m1", amount: 10000 }],
              split: { mode: "equal", among: ["m1", "m2"] },
            },
          ],
          payments: [{ id: "p1", date: n.Dates.today(), from: "m2", to: "m1", amount: 5000, currency: "ARS" }],
        }),
        n.Schema.sharedEvent({
          id: "viejo",
          name: "Asado",
          date: "2026-11-01",
          members: [
            { id: "m1", name: "Yo" },
            { id: "m2", name: "Ana" },
          ],
          items: [],
          payments: [],
        }),
      ];
    });
    n.Router.go("compartidos");
  });
  // El que se movió hace menos va primero, aunque esté a mano, y no se ve apagado
  const rows = page.locator('[data-action="open-shared"]');
  await expect(rows.first()).toContainText("Depto");
  await expect(rows.first().locator(".badge")).toHaveText("Al día");
  await expect(page.locator(".item--off")).toHaveCount(0);

  await rows.first().click();
  await expect(page.getByText("El grupo sigue abierto")).toBeVisible();
  await page.locator('[data-action="add-shared-item"]').click();
  await modal.locator('input[name="description"]').fill("Gas");
  await modal.locator('input[name="amount"]').fill("4000");
  await modal.locator('button[type="submit"]').click();
  await expect(page.getByText("El grupo sigue abierto")).toHaveCount(0);
  await expect(page.locator(".card__head .badge")).toHaveCount(0);
  // Vuelve a decir quién le paga a quién: Ana le debe la mitad del gas
  await expect(page.locator('[data-action="shared-pay"][data-from="m2"][data-amount="2000"]')).toBeVisible();
  expect(errors).toEqual([]);
});
