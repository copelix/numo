import { describe, expect, it } from "vitest";
import { Schema } from "../../src/core/schema.js";
import { balanceOf, balances, isSettled, legacyBalances, transfers } from "../../src/core/split.js";

/** Un grupo con el formato de antes de los miembros con id. */
const oldGroup = (extra = {}) => ({
  id: "g1",
  name: "Viaje a Mendoza",
  date: "2026-10-05",
  currency: "ARS",
  people: ["Yo", "Pitote", "Garu", "Baren"],
  items: [
    { id: "i1", description: "Nafta", amount: 85000, paidBy: 0, among: [0, 1, 2, 3] },
    { id: "i2", description: "Vinos", amount: 37333.33, paidBy: 1, among: [1, 2, 3] }, // Yo no tomo
    { id: "i3", description: "Cabaña", amount: 240000.5, paidBy: 2, among: [0, 1, 2, 3] },
    { id: "i4", description: "Cena", amount: 99999.99, paidBy: 3, among: [0, 2] }, // solo dos
  ],
  expenseId: "gasto-mi-parte",
  ...extra,
});

describe("migración de gastos compartidos", () => {
  it("los saldos dan exactamente igual antes y después", () => {
    const old = oldGroup();
    const before = legacyBalances(old);
    const ev = Schema.sharedEvent(old);
    expect(ev.members).toEqual([
      { id: "m1", name: "Yo" },
      { id: "m2", name: "Pitote" },
      { id: "m3", name: "Garu" },
      { id: "m4", name: "Baren" },
    ]);
    const after = balances(ev);
    for (let i = 0; i < before.length; i++) {
      expect(after[i].name).toBe(before[i].name);
      expect(after[i].by.ARS.paid).toBe(before[i].paid);
      expect(after[i].by.ARS.share).toBe(before[i].share);
      expect(after[i].by.ARS.balance).toBe(before[i].balance);
    }
  });

  it("conserva quién quedó afuera de cada gasto, la moneda, la fecha y el gasto anotado", () => {
    const ev = Schema.sharedEvent(oldGroup());
    expect(ev.items[1].split.among).toEqual(["m2", "m3", "m4"]);
    expect(ev.items[3].split.among).toEqual(["m1", "m3"]);
    expect(ev.items[1].payers).toEqual([{ m: "m2", amount: 37333.33 }]);
    expect(ev.items.every(it => it.currency === "ARS" && it.rate === 1 && it.date === "2026-10-05")).toBe(true);
    expect(ev.expenseId).toBe("gasto-mi-parte");
    expect(ev.dolar).toBe("bolsa");
    expect(ev.settled).toBeUndefined();
    expect(ev.people).toBeUndefined();
  });

  it("un grupo saldado pasa a tener los pagos que faltaban, y queda saldado porque todo da cero", () => {
    const old = oldGroup({ settled: true });
    const ev = Schema.sharedEvent(old);
    const expected = transfers(Schema.sharedEvent(oldGroup()));
    expect(ev.payments).toHaveLength(expected.length);
    expect(ev.payments.every(p => p.note === "Saldado antes de la actualización")).toBe(true);
    expect(ev.payments.map(p => [p.from, p.to, p.amount])).toEqual(expected.map(t => [t.from, t.to, t.amount]));
    expect(isSettled(ev)).toBe(true);
    // Sin pagos, los saldos son los de antes
    expect(balances({ ...ev, payments: [] }).map(r => balanceOf(r, "ARS"))).toEqual(
      legacyBalances(old).map(r => r.balance),
    );
  });

  it("un grupo sin saldar no queda saldado ni con pagos", () => {
    const ev = Schema.sharedEvent(oldGroup());
    expect(ev.payments).toEqual([]);
    expect(isSettled(ev)).toBe(false);
  });

  it("migrar dos veces no cambia nada (lo nuevo se respeta tal cual)", () => {
    const once = Schema.sharedEvent(oldGroup({ settled: true }));
    const twice = Schema.sharedEvent(JSON.parse(JSON.stringify(once)));
    expect(twice).toEqual(once);
  });

  it("todo el estado viejo pasa por normalize sin perder grupos", () => {
    const s = Schema.normalize({ version: 2, shared: [oldGroup(), oldGroup({ id: "g2", settled: true })] });
    expect(s.shared.map(g => g.id)).toEqual(["g1", "g2"]);
    expect(s.shared.map(g => isSettled(g))).toEqual([false, true]);
  });
});
