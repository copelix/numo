import { beforeEach, describe, expect, it } from "vitest";
import { Inflation } from "../../src/core/inflation.js";
import { Schema } from "../../src/core/schema.js";
import { Shared } from "../../src/core/shared.js";
import { Store } from "../../src/core/store.js";

beforeEach(() => {
  Store.state = Schema.normalize({ version: 2 });
});

describe("inflación", () => {
  it("lleva pesos de un mes a otro con el IPC del INDEC", () => {
    expect(Inflation.factor("2026-08", "2026-09").factor).toBeCloseTo(1.019);
    expect(
      Inflation.accumulated([
        "2026-01",
        "2026-02",
        "2026-03",
        "2026-04",
        "2026-05",
        "2026-06",
        "2026-07",
        "2026-08",
        "2026-09",
      ]).pct,
    ).toBeCloseTo(23.7, 1);
  });
  it("sin dato usa el último publicado y lo marca como estimado", () => {
    const { estimated } = Inflation.factor("2026-09", "2026-11");
    expect(estimated).toEqual(["2026-10", "2026-11"]);
  });
  it("lo que carga la persona pisa al dato de fábrica", () => {
    Store.state.settings.ipc["2026-09"] = 3;
    expect(Inflation.rate("2026-09")).toBe(3);
  });
});

describe("gastos compartidos", () => {
  const ev = () =>
    Schema.sharedEvent({
      name: "Viaje",
      people: ["Yo", "Sofía", "Martín", "Lucía"],
      items: [
        { description: "Alojamiento", amount: 240000, paidBy: 0 },
        { description: "Auto", amount: 96000, paidBy: 1 },
        { description: "Combustible", amount: 48000, paidBy: 2 },
      ],
    });
  it("calcula cuánto puso y cuánto le toca a cada uno", () => {
    expect(Shared.balances(ev()).map(r => Math.round(r.by.ARS.balance))).toEqual([144000, 0, -48000, -96000]);
  });
  it("resuelve con la menor cantidad de transferencias", () => {
    expect(Shared.transfers(ev())).toEqual([
      { from: "m4", to: "m1", amount: 96000, currency: "ARS" },
      { from: "m3", to: "m1", amount: 48000, currency: "ARS" },
    ]);
  });
  it("divide solo entre los que participaron de cada gasto", () => {
    const e = Schema.sharedEvent({
      name: "Cena",
      people: ["Yo", "Ana", "Leo"],
      items: [{ description: "Vino", amount: 9000, paidBy: 1, among: [1, 2] }],
    });
    expect(Shared.transfers(e)).toEqual([{ from: "m3", to: "m2", amount: 4500, currency: "ARS" }]);
  });
  it("arma un resumen para mandar al grupo", () => {
    const text = Shared.summary(ev());
    expect(text).toContain("Lucía le pasa");
    expect(text).toContain("Hecho con Numo. Usala gratis: https://numo.net.ar");
  });
});

describe("grupos que duran meses", () => {
  it("la última fecha con movimiento es la del gasto o pago más nuevo", () => {
    const ev = {
      date: "2026-10-01",
      items: [{ date: "2026-11-20" }, { date: "2026-10-05" }],
      payments: [{ date: "2026-12-02" }],
    };
    expect(Shared.lastMove(ev)).toBe("2026-12-02");
    expect(Shared.lastMove({ date: "2026-10-01", items: [{}], payments: [] })).toBe("2026-10-01");
  });

  it("quedar a mano no cierra el grupo: un gasto nuevo vuelve a abrir las cuentas", () => {
    const members = [
      { id: "a", name: "Ana" },
      { id: "b", name: "Beto" },
    ];
    const item = (id, amount) => ({
      id,
      description: id,
      amount,
      currency: "ARS",
      date: "2026-12-01",
      payers: [{ m: "a", amount }],
      split: { mode: "equal", among: ["a", "b"] },
    });
    const ev = Schema.sharedEvent({
      name: "Depto",
      currency: "ARS",
      members,
      items: [item("luz", 1000)],
      payments: [{ id: "p", date: "2026-12-02", from: "b", to: "a", amount: 500, currency: "ARS" }],
    });
    expect(Shared.isSettled(ev)).toBe(true);
    ev.items.push(item("gas", 2000));
    expect(Shared.isSettled(ev)).toBe(false);
    expect(Shared.transfers(ev)).toEqual([expect.objectContaining({ from: "b", to: "a", amount: 1000 })]);
  });
});
