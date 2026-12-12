import { afterEach, describe, expect, it, vi } from "vitest";
import { PaymentMethods } from "../../src/core/payment-methods.js";
import { Schema } from "../../src/core/schema.js";
import { applyMovements } from "../../src/core/sheet-import.js";
import { Store } from "../../src/core/store.js";
import { Transfer } from "../../src/core/transfer.js";
import { Sync } from "../../src/sync/sync.js";
import { Toast } from "../../src/ui/toast.js";

afterEach(() => vi.restoreAllMocks());

const expense = (description, paymentMethod) => ({
  description,
  amount: 100,
  currency: "ARS",
  date: "2026-11-01",
  categoryId: "otros",
  paymentMethod,
});

describe("métodos de pago propios", () => {
  it("con datos de antes, la lista se arma con los métodos que ya se usaban", () => {
    const s = Schema.normalize({
      version: 2,
      expenses: [expense("a", "Ualá"), expense("b", "ualá"), expense("c", "Efectivo"), expense("d", "")],
      subscriptions: [
        {
          name: "x",
          amount: 1,
          currency: "ARS",
          frequency: "mensual",
          nextDate: "2026-12-01",
          paymentMethod: "Cuenta DNI",
        },
      ],
    });
    expect(s.settings.paymentMethods).toEqual(["Cuenta DNI", "Ualá"]);
  });

  it("quitar uno de la lista no cambia los gastos ni lo hace volver", () => {
    const state = Schema.normalize({ version: 2, expenses: [expense("a", "Ualá")] });
    PaymentMethods.forget(state, "Ualá");
    expect(state.settings.paymentMethods).toEqual([]);
    expect(state.expenses[0].paymentMethod).toBe("Ualá");
    // Al volver a abrir (o sincronizar) sigue quitado: la lista guardada manda
    expect(Schema.normalize(JSON.parse(JSON.stringify(state))).settings.paymentMethods).toEqual([]);
  });

  it("no suma los de Numo, vacíos ni repetidos", () => {
    const state = Schema.normalize({ version: 2 });
    expect(PaymentMethods.remember(state, "Ualá")).toBe(true);
    expect(PaymentMethods.remember(state, " ualá ")).toBe(false);
    expect(PaymentMethods.remember(state, "Efectivo")).toBe(false);
    expect(PaymentMethods.remember(state, "")).toBe(false);
    expect(state.settings.paymentMethods).toEqual(["Ualá"]);
  });

  it("solo las tarjetas de la lista marcan solo el tilde; un método propio no", () => {
    expect(PaymentMethods.isCard("Tarjeta de crédito")).toBe(true);
    expect(PaymentMethods.isCard("Tarjeta de débito")).toBe(true);
    expect(PaymentMethods.isCard("Tarjeta Naranja")).toBe(false);
    expect(PaymentMethods.isCard("Visa")).toBe(false);
  });

  it("un gasto importado con un método nuevo lo suma a la lista", () => {
    const state = Schema.normalize({ version: 2 });
    applyMovements(state, { expenses: [{ ...expense("a", "Mastercard"), category: "" }], incomes: [] }, "otros");
    expect(state.settings.paymentMethods).toEqual(["Mastercard"]);
  });

  it("el CSV de Numo también suma los métodos nuevos", () => {
    Store.state = Schema.normalize({ version: 2 });
    vi.spyOn(Store, "save").mockImplementation(() => {});
    vi.spyOn(Toast, "show").mockImplementation(() => {});
    Transfer.importCSV(
      "tipo;nombre;monto;moneda;fecha;categoria;metodo_pago\ngasto;Café;1500;ARS;2026-11-02;Comida;Modo",
    );
    expect(Store.state.settings.paymentMethods).toEqual(["Modo"]);
  });

  it("viaja con la cuenta (documento core) y con la copia de seguridad", () => {
    const state = Schema.normalize({ version: 2, settings: { paymentMethods: ["Ualá"] } });
    expect(Sync.split(state).get("core").settings.paymentMethods).toEqual(["Ualá"]);
    const restored = Schema.normalize(JSON.parse(JSON.stringify(state)));
    expect(restored.settings.paymentMethods).toEqual(["Ualá"]);
  });
});
