import { describe, expect, it } from "vitest";
import { Schema } from "../../src/core/schema.js";
import {
  balanceOf,
  balances,
  checkPayers,
  checkSplit,
  isSettled,
  itemTotal,
  shares,
  transfers,
} from "../../src/core/split.js";

const members = [
  { id: "m1", name: "Yo" },
  { id: "m2", name: "Ana" },
  { id: "m3", name: "Leo" },
];
const item = (split, extra = {}) => ({
  description: "Gasto",
  amount: 9000,
  currency: "ARS",
  payers: [{ m: "m1", amount: 9000 }],
  split,
  ...extra,
});
const group = (items, payments = []) => Schema.sharedEvent({ name: "Cena", currency: "ARS", members, items, payments });
const round = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, Math.round(v * 100) / 100]));

describe("formas de dividir", () => {
  it("partes iguales, dejando a alguien afuera", () => {
    expect(shares(item({ mode: "equal", among: ["m1", "m2"] }))).toEqual({ m1: 4500, m2: 4500 });
  });
  it("montos exactos", () => {
    expect(shares(item({ mode: "exact", values: { m1: 2000, m2: 3000, m3: 4000 } }))).toEqual({
      m1: 2000,
      m2: 3000,
      m3: 4000,
    });
  });
  it("porcentajes", () => {
    expect(shares(item({ mode: "percent", values: { m1: 50, m2: 30, m3: 20 } }))).toEqual({
      m1: 4500,
      m2: 2700,
      m3: 1800,
    });
  });
  it("partes («yo cuento 2»)", () => {
    expect(shares(item({ mode: "shares", values: { m1: 2, m2: 1 } }))).toEqual({ m1: 6000, m2: 3000 });
  });

  it("valida que la suma cierre y dice cuánto falta o sobra", () => {
    expect(checkSplit(item({ mode: "exact", values: { m1: 2000, m2: 3000 } }))).toEqual({
      ok: false,
      diff: 4000,
      unit: "money",
    });
    expect(checkSplit(item({ mode: "exact", values: { m1: 6000, m2: 4000 } }))).toEqual({
      ok: false,
      diff: -1000,
      unit: "money",
    });
    expect(checkSplit(item({ mode: "percent", values: { m1: 50, m2: 40 } }))).toEqual({
      ok: false,
      diff: 10,
      unit: "pct",
    });
    expect(checkSplit(item({ mode: "percent", values: { m1: 50, m2: 50 } })).ok).toBe(true);
    expect(checkSplit(item({ mode: "equal", among: [] })).ok).toBe(false);
  });
});

describe("propina e impuestos", () => {
  it("se suman al consumo y se reparten en proporción a lo que consumió cada uno, no en partes iguales", () => {
    const it2 = item({ mode: "exact", values: { m1: 1000, m2: 8000 } }, { tip: 10, tax: 5 });
    expect(itemTotal(it2)).toBe(10350);
    expect(round(shares(it2))).toEqual({ m1: 1150, m2: 9200 });
  });
});

describe("varios pagadores", () => {
  it("«yo puse 60 y otro puso 40»: los saldos lo reflejan", () => {
    const ev = group([
      item(
        { mode: "equal", among: ["m1", "m2"] },
        {
          amount: 100,
          payers: [
            { m: "m1", amount: 60 },
            { m: "m2", amount: 40 },
          ],
        },
      ),
    ]);
    const rows = balances(ev);
    expect(balanceOf(rows[0], "ARS")).toBe(10);
    expect(balanceOf(rows[1], "ARS")).toBe(-10);
    expect(transfers(ev)).toEqual([{ from: "m2", to: "m1", amount: 10, currency: "ARS" }]);
  });
  it("lo pagado tiene que sumar el total con propina", () => {
    const it2 = item({ mode: "equal", among: ["m1"] }, { amount: 100, tip: 10, payers: [{ m: "m1", amount: 100 }] });
    expect(checkPayers(it2)).toEqual({ ok: false, diff: 10 });
  });
});

describe("pagos", () => {
  it("un pago parcial achica la deuda y queda en el historial; el resto sigue pendiente", () => {
    const items = [item({ mode: "equal", among: ["m1", "m2", "m3"] })];
    const ev = group(items, [
      { id: "p1", date: "2026-12-12", from: "m2", to: "m1", amount: 1000, currency: "ARS", note: "Una parte" },
    ]);
    expect(transfers(ev)).toEqual([
      { from: "m3", to: "m1", amount: 3000, currency: "ARS" },
      { from: "m2", to: "m1", amount: 2000, currency: "ARS" },
    ]);
    expect(isSettled(ev)).toBe(false);
  });
});

describe("guardado", () => {
  it("guarda la forma de dividir, la propina, varios pagadores y los datos para pagar", () => {
    const ev = Schema.sharedEvent({
      name: "Cena",
      currency: "ARS",
      members: [
        { id: "m1", name: "Yo", pay: { mp: " yo.mp ", venmo: "", otro: "x" } },
        { id: "m2", name: "Ana" },
      ],
      items: [
        {
          description: "Pizza",
          amount: 100,
          payers: [
            { m: "m1", amount: 60 },
            { m: "m2", amount: 55 },
          ],
          split: { mode: "percent", values: { m1: 70, m2: 30, m9: 10 } },
          tip: 15,
          tax: 0,
        },
      ],
    });
    expect(ev.members[0].pay).toEqual({ mp: "yo.mp" });
    expect(ev.members[1].pay).toBeUndefined();
    expect(ev.items[0]).toMatchObject({
      payers: [
        { m: "m1", amount: 60 },
        { m: "m2", amount: 55 },
      ],
      split: { mode: "percent", among: ["m1", "m2"], values: { m1: 70, m2: 30 } },
      tip: 15,
    });
    expect(ev.items[0].tax).toBeUndefined();
  });
});
