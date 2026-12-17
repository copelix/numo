import { beforeEach, describe, expect, it } from "vitest";
import { Goals } from "../../src/core/goals.js";
import { Schema } from "../../src/core/schema.js";
import { Store } from "../../src/core/store.js";
import { Dates } from "../../src/lib/dates.js";

beforeEach(() => {
  Store.state = Schema.normalize({ version: 2, settings: { rates: { ARS: 1000 } } });
});

describe("metas con formato viejo", () => {
  it("una meta sin moneda queda en tu moneda y conserva lo ahorrado", () => {
    const st = Schema.normalize({
      version: 2,
      settings: { rates: { ARS: 1000 } },
      goals: [{ id: "g1", name: "Auto", target: 5000000, saved: 1200000, deadline: "" }],
    });
    expect(st.goals[0]).toEqual({
      id: "g1",
      name: "Auto",
      target: 5000000,
      currency: "ARS",
      saved: 1200000,
      deadline: "",
    });
    Store.state = st;
    expect(Goals.progress(st.goals[0]).pct).toBeCloseTo(24);
  });

  it("si tu moneda es otra, la meta vieja queda en esa moneda", () => {
    const st = Schema.normalize({
      version: 2,
      settings: { baseCurrency: "EUR" },
      goals: [{ name: "Viaje", target: 900 }],
    });
    expect(st.goals[0].currency).toBe("EUR");
  });

  it("descarta monedas inventadas y ahorros negativos en dólares", () => {
    const g = Schema.goal({ name: "X", target: 10, currency: "ZZZ", savedUsd: -5 }, "ARS");
    expect(g.currency).toBe("ARS");
    expect(g).not.toHaveProperty("savedUsd");
  });
});

describe("metas en pesos y en dólares", () => {
  it("suma lo ahorrado en las dos monedas en la moneda del objetivo", () => {
    const g = Schema.goal({ name: "Viaje", target: 2500, currency: "USD", saved: 500000, savedUsd: 1000 });
    const p = Goals.progress(g);
    expect(p.saved).toBeCloseTo(1500);
    expect(p.left).toBeCloseTo(1000);
    expect(p.pct).toBeCloseTo(60);
    expect(Goals.parts(g)).toEqual([
      [500000, "ARS"],
      [1000, "USD"],
    ]);
  });

  it("una meta en pesos cuenta los dólares al dólar elegido", () => {
    const g = Schema.goal({ name: "Fondo", target: 3000000, saved: 1000000, savedUsd: 1000 });
    expect(Goals.savedIn(g)).toBeCloseTo(2000000);
    Store.state.settings.rates.ARS = 2000;
    expect(Goals.savedIn(g)).toBeCloseTo(3000000);
    expect(Goals.progress(g).done).toBe(true);
  });

  it("calcula cuánto ahorrar por mes hasta la fecha límite", () => {
    const today = Dates.today();
    const g = Schema.goal({ name: "Viaje", target: 1200, currency: "USD", deadline: Dates.addDays(today, 365) });
    expect(Goals.progress(g, today).perMonth).toBeCloseTo(1200 / (365 / 30.44));
  });

  it("si tu moneda es el dólar, hay una sola moneda y no se cuenta savedUsd aparte", () => {
    Store.state.settings.baseCurrency = "USD";
    expect(Goals.currencies()).toEqual(["USD"]);
    const g = { name: "X", target: 100, currency: "USD", saved: 40, savedUsd: 30 };
    expect(Goals.savedIn(g)).toBe(40);
  });
});
