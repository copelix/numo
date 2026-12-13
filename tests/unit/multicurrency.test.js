import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FX } from "../../src/core/fx.js";
import { Schema } from "../../src/core/schema.js";
import { Shared } from "../../src/core/shared.js";
import {
  balanceOf,
  balances,
  conversionRecord,
  convertedBalances,
  isSettled,
  transfers,
  transfersIn,
} from "../../src/core/split.js";
import { Store } from "../../src/core/store.js";

/** Respuestas simuladas de ArgentinaDatos y Frankfurter. */
function fakeFetch({ down = false, missing = [] } = {}) {
  return vi.fn(async url => {
    if (down) throw new Error("sin red");
    const m = /dolares\/(\w+)\/(\d{4})\/(\d{2})\/(\d{2})$/.exec(url);
    if (m) {
      const date = `${m[2]}-${m[3]}-${m[4]}`;
      if (missing.includes(date)) return new Response("{}", { status: 404 });
      const venta = { bolsa: 1665.4, blue: 1680, oficial: 1655, tarjeta: 2151.5 }[m[1]];
      return new Response(JSON.stringify({ casa: m[1], compra: venta - 10, venta, fecha: date }));
    }
    const f = /frankfurter\.dev\/v1\/([\d-]+)\?base=USD&symbols=(\w+)/.exec(url);
    if (f)
      return new Response(JSON.stringify({ amount: 1, base: "USD", date: "2026-12-11", rates: { [f[2]]: 0.92421 } }));
    return new Response("{}", { status: 404 });
  });
}

beforeEach(() => {
  Store.state = Schema.normalize({ version: 2 });
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("cotizaciones", () => {
  it("peso ↔ dólar con ArgentinaDatos, del tipo de dólar del grupo", async () => {
    const fetcher = fakeFetch();
    const q = await FX.quote("USD", "ARS", "2026-12-12", { dolar: "bolsa", fetcher });
    expect(q).toMatchObject({ rate: 1665.4, date: "2026-12-12", cached: false });
    expect(q.source).toBe("ArgentinaDatos (dólar MEP)");
    expect((await FX.quote("USD", "ARS", "2026-12-12", { dolar: "blue", fetcher })).rate).toBe(1680);
    expect((await FX.quote("ARS", "USD", "2026-12-12", { fetcher })).rate).toBeCloseTo(1 / 1665.4, 6);
  });

  it("dólar ↔ euro con Frankfurter, y peso ↔ euro pasando por el dólar", async () => {
    const fetcher = fakeFetch();
    expect(await FX.quote("USD", "EUR", "2026-12-12", { fetcher })).toMatchObject({
      rate: 0.92421,
      source: "Frankfurter (BCE)",
      date: "2026-12-11",
    });
    const eurArs = await FX.quote("EUR", "ARS", "2026-12-12", { fetcher });
    expect(eurArs.rate).toBeCloseTo(1665.4 / 0.92421, 4);
    expect(eurArs.source).toBe("Frankfurter (BCE) y ArgentinaDatos (dólar MEP)");
  });

  it("si ese día no tiene dato, usa el del día anterior", async () => {
    const q = await FX.quote("USD", "ARS", "2026-12-12", { fetcher: fakeFetch({ missing: ["2026-12-12"] }) });
    expect(q.date).toBe("2026-12-11");
  });

  it("sin conexión usa la última guardada y lo avisa; sin nada guardado no inventa", async () => {
    expect(await FX.quote("USD", "ARS", "2026-12-12", { fetcher: fakeFetch({ down: true }) })).toBeNull();
    await FX.quote("USD", "ARS", "2026-12-10", { fetcher: fakeFetch() });
    const q = await FX.quote("USD", "ARS", "2026-12-12", { fetcher: fakeFetch({ down: true }) });
    expect(q).toMatchObject({ rate: 1665.4, date: "2026-12-10", cached: true });
  });

  it("monedas sin fuente automática se escriben a mano", async () => {
    expect(FX.supported("UYU", "ARS")).toBe(false);
    expect(await FX.quote("UYU", "ARS", "2026-12-12", { fetcher: fakeFetch() })).toBeNull();
    expect(await FX.quote("ARS", "ARS", "2026-12-12")).toMatchObject({ rate: 1 });
  });
});

describe("saldos por moneda", () => {
  const group = () =>
    Schema.sharedEvent({
      name: "Viaje a Brasil",
      currency: "ARS",
      members: [
        { id: "m1", name: "Yo" },
        { id: "m2", name: "Ana" },
      ],
      items: [
        {
          description: "Hotel",
          amount: 80,
          currency: "USD",
          rate: 1600,
          rateSource: "ArgentinaDatos (dólar MEP)",
          payers: [{ m: "m1", amount: 80 }],
          split: { mode: "equal", among: ["m1", "m2"] },
        },
        {
          description: "Súper",
          amount: 24000,
          currency: "ARS",
          payers: [{ m: "m2", amount: 24000 }],
          split: { mode: "equal", among: ["m1", "m2"] },
        },
      ],
      payments: [],
    });

  it("cada moneda por separado: «Te deben US$ 40 y debés $ 12.000»", () => {
    const ev = group();
    const [yo] = balances(ev);
    expect(balanceOf(yo, "USD")).toBe(40);
    expect(balanceOf(yo, "ARS")).toBe(-12000);
    expect(transfers(ev)).toEqual([
      { from: "m1", to: "m2", amount: 12000, currency: "ARS" },
      { from: "m2", to: "m1", amount: 40, currency: "USD" },
    ]);
    expect(Shared.describe(Shared.myBalances(ev))).toMatch(/^Te deben US\$\s?40 y debés \$\s?12\.000$/);
  });

  it("el total del grupo usa la cotización guardada en cada gasto, no la de hoy", () => {
    expect(Shared.total(group())).toBe(80 * 1600 + 24000);
  });

  it("pasar todo a una moneda: se puede mirar sin cambiar nada, o saldar con un pase de moneda", () => {
    const ev = group();
    const conv = convertedBalances(ev, "ARS", { USD: 1650 });
    expect(conv.map(r => r.by.ARS.balance)).toEqual([40 * 1650 - 12000, 12000 - 40 * 1650]);
    expect(transfersIn(conv, "ARS")).toEqual([{ from: "m2", to: "m1", amount: 54000, currency: "ARS" }]);
    // Saldar: el pase de moneda más el pago dejan todo en cero
    const record = conversionRecord(ev, "ARS", { USD: 1650 }, { id: "c1", date: "2026-12-12" });
    ev.payments.push(record, {
      id: "p1",
      date: "2026-12-12",
      from: "m2",
      to: "m1",
      amount: 54000,
      currency: "ARS",
      note: "",
    });
    expect(isSettled(ev)).toBe(true);
    // Los gastos guardados no cambiaron
    expect(ev.items[0]).toMatchObject({ amount: 80, currency: "USD", rate: 1600 });
  });

  it("un gasto nuevo en otra moneda queda sin convertir; tu parte se pasa recién al anotarla", () => {
    Store.state.settings.rates.ARS = 1500;
    const ev = group();
    ev.items[0].rate = 0; // así se guarda ahora un gasto en otra moneda
    expect(Shared.myShareByCurrency(ev)).toEqual({ USD: 40, ARS: 12000 });
    expect(Shared.myShareInGroupCurrency(ev)).toBe(40 * 1500 + 12000);
    // Los saldos no dependen de ninguna cotización
    expect(Shared.describe(Shared.myBalances(ev))).toMatch(/^Te deben US\$\s?40 y debés \$\s?12\.000$/);
  });

  it("un grupo nuevo usa el dólar MEP salvo que se elija otro", () => {
    expect(group().dolar).toBe("bolsa");
    expect(Schema.sharedEvent({ ...group(), dolar: "blue" }).dolar).toBe("blue");
    expect(Schema.sharedEvent({ ...group(), dolar: "cualquiera" }).dolar).toBe("bolsa");
  });
});
