import { beforeEach, describe, expect, it } from "vitest";
import { Finance } from "../../src/core/finance.js";
import { Schema } from "../../src/core/schema.js";
import { SharedPersonal } from "../../src/core/shared-personal.js";
import { Store } from "../../src/core/store.js";

const members = [
  { id: "m1", name: "Yo" },
  { id: "m2", name: "Ana" },
];
const group = (extra = {}) => ({
  id: "g",
  name: "Viaje",
  currency: "ARS",
  members,
  items: [
    {
      id: "i1",
      description: "Hotel",
      date: "2026-12-01",
      amount: 100,
      currency: "USD",
      rate: 1600,
      payers: [{ m: "m2", amount: 100 }],
      split: { mode: "equal", among: ["m1", "m2"] },
    },
    {
      id: "i2",
      description: "Súper",
      date: "2026-12-02",
      amount: 30000,
      currency: "ARS",
      payers: [{ m: "m1", amount: 30000 }],
      split: { mode: "equal", among: ["m1", "m2"] },
    },
    {
      id: "i3",
      description: "Regalo para Yo",
      date: "2026-12-03",
      amount: 5000,
      currency: "ARS",
      payers: [{ m: "m2", amount: 5000 }],
      split: { mode: "equal", among: ["m2"] },
    },
  ],
  payments: [],
  personal: "auto",
  ...extra,
});
const linked = () => Store.state.expenses.filter(e => e.shared).sort((a, b) => a.date.localeCompare(b.date));

beforeEach(() => {
  Store.state = Schema.normalize({ version: 2, settings: { rates: { ARS: 1500 } }, shared: [group()] });
  SharedPersonal.sync(Store.state);
});

describe("tu parte de los gastos compartidos entra sola a tus gastos", () => {
  it("una por gasto donde tenés parte, en tu moneda, con la cotización guardada en el gasto", () => {
    expect(linked().map(e => [e.id, e.description, e.amount, e.currency, e.date])).toEqual([
      ["sh-g-i1", "Hotel · Viaje", 80000, "ARS", "2026-12-01"], // 50 USD × 1600 (no la cotización de hoy, 1500)
      ["sh-g-i2", "Súper · Viaje", 15000, "ARS", "2026-12-02"],
    ]);
    expect(linked().every(e => e.categoryId === "comida" && !e.recurring)).toBe(true);
  });

  it("si cambia o se borra el gasto compartido, el tuyo también", () => {
    const g = Store.state.shared[0];
    g.items[1].amount = 40000;
    g.items = g.items.filter(it => it.id !== "i1");
    expect(SharedPersonal.sync(Store.state)).toBe(2);
    expect(linked().map(e => [e.id, e.amount])).toEqual([["sh-g-i2", 20000]]);
    Store.state.shared = [];
    SharedPersonal.sync(Store.state);
    expect(linked()).toEqual([]);
  });

  it("respeta la categoría y el método de pago que cambies a mano", () => {
    const e = Store.state.expenses.find(x => x.id === "sh-g-i2");
    e.categoryId = "transporte";
    e.paymentMethod = "Efectivo";
    Store.state.shared[0].items[1].amount = 50000;
    SharedPersonal.sync(Store.state);
    expect(Store.state.expenses.find(x => x.id === "sh-g-i2")).toMatchObject({
      amount: 25000,
      categoryId: "transporte",
      paymentMethod: "Efectivo",
    });
  });

  it("se puede apagar por grupo: se van los vinculados", () => {
    Store.state.shared[0].personal = "off";
    SharedPersonal.sync(Store.state);
    expect(linked()).toEqual([]);
  });

  it("sin cambios no toca nada, y el id fijo evita duplicados entre dispositivos", () => {
    expect(SharedPersonal.sync(Store.state)).toBe(0);
    const copy = JSON.parse(JSON.stringify(Store.state));
    SharedPersonal.sync(copy);
    expect(copy.expenses.filter(e => e.shared)).toHaveLength(2);
  });

  it("si el grupo no está en tu moneda principal, el último paso usa las cotizaciones de Ajustes", () => {
    Store.state = Schema.normalize({
      version: 2,
      settings: { rates: { ARS: 1500 } },
      shared: [
        group({
          currency: "USD",
          items: [
            {
              id: "u",
              description: "Cena",
              date: "2026-12-05",
              amount: 40,
              currency: "USD",
              payers: [{ m: "m2", amount: 40 }],
              split: { mode: "equal", among: ["m1", "m2"] },
            },
          ],
        }),
      ],
    });
    SharedPersonal.sync(Store.state);
    expect(linked()[0]).toMatchObject({ amount: 30000, currency: "ARS" });
  });

  it("los grupos de antes de esta opción arrancan apagados: no cambian los meses ya cerrados", () => {
    const { personal: _, ...old } = group();
    Store.state = Schema.normalize({ version: 2, shared: [old] });
    expect(Store.state.shared[0].personal).toBe("off");
    Finance.settle();
    expect(linked()).toEqual([]);
  });

  it("los grupos con «mi parte» anotada a mano quedan apagados, para no contar dos veces", () => {
    Store.state = Schema.normalize({
      version: 2,
      expenses: [
        {
          id: "manual",
          description: "Viaje (mi parte)",
          amount: 95000,
          currency: "ARS",
          date: "2026-12-01",
          categoryId: "comida",
        },
      ],
      shared: [{ ...group(), personal: undefined, expenseId: "manual" }],
    });
    expect(Store.state.shared[0].personal).toBe("off");
    Finance.settle();
    expect(linked()).toEqual([]);
    expect(Store.state.expenses.map(e => e.id)).toEqual(["manual"]);
  });

  it("también se pone al día al abrir la app (Finance.settle)", () => {
    Store.state.expenses = Store.state.expenses.filter(e => !e.shared);
    Finance.settle();
    expect(linked()).toHaveLength(2);
  });

  it("los del grupo de ejemplo quedan marcados como ejemplo y no cuentan como datos tuyos", () => {
    Store.state = Schema.normalize({ version: 2, shared: [{ ...group(), demo: true }] });
    SharedPersonal.sync(Store.state);
    expect(linked().every(e => e.demo)).toBe(true);
    expect(Store.hasUserData()).toBe(false);
  });
});

describe("grupos a los que te sumaste antes de poder elegir", () => {
  const joined = (id, extra = {}) => ({
    id,
    personal: "off",
    cloud: { role: "member", me: "m1", accounts: [] },
    ...extra,
  });

  it("prende tu parte una sola vez, salvo en los tuyos y en los que anotaste a mano", () => {
    const state = {
      settings: {},
      shared: [
        joined("a"),
        joined("b", { expenseId: "manual" }),
        joined("c", { cloud: { role: "owner", me: "m1", accounts: [] } }),
        { id: "local", personal: "off" },
      ],
    };
    expect(SharedPersonal.adoptJoined(state)).toBe(1);
    expect(state.shared.map(g => g.personal)).toEqual(["auto", "off", "off", "off"]);
    expect(state.settings.sharedAutoJoined).toBe(true);
    // Lo que elijas después se respeta: no vuelve a prenderse
    state.shared[0].personal = "off";
    expect(SharedPersonal.adoptJoined(state)).toBeNull();
    expect(state.shared[0].personal).toBe("off");
  });

  it("puede trabajar sobre los grupos recién traídos de la nube", () => {
    const state = { settings: {}, shared: [] };
    const groups = [joined("a")];
    expect(SharedPersonal.adoptJoined(state, groups)).toBe(1);
    expect(groups[0].personal).toBe("auto");
  });

  it("la marca se conserva al normalizar los datos guardados", () => {
    const st = Schema.normalize({ version: 2, settings: { sharedAutoJoined: true } });
    expect(st.settings.sharedAutoJoined).toBe(true);
  });
});
