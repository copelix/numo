import { describe, expect, it } from "vitest";
import { DEFAULT_CARD_TAX } from "../../src/config.js";
import { Field, OTHER_PAYMENT } from "../../src/ui/fields.js";

describe("método de pago", () => {
  it("lee el de la lista o el escrito en «Otro»", () => {
    expect(Field.readPaymentMethod({ paymentMethod: "Efectivo" })).toBe("Efectivo");
    expect(Field.readPaymentMethod({ paymentMethod: OTHER_PAYMENT, paymentMethodOther: "  Ualá " })).toBe("Ualá");
    expect(Field.readPaymentMethod({ paymentMethod: OTHER_PAYMENT, paymentMethodOther: "x".repeat(60) })).toHaveLength(
      40,
    );
    expect(Field.readPaymentMethod({ paymentMethod: "" })).toBe("");
    expect(Field.readPaymentMethod({})).toBe("");
  });

  it("crédito y débito cuentan como tarjeta (las dos pagan la percepción en moneda extranjera)", () => {
    expect(Field.isCard("Tarjeta de crédito")).toBe(true);
    expect(Field.isCard("Tarjeta de débito")).toBe(true);
    expect(Field.isCard("Débito")).toBe(true);
    expect(Field.isCard("Efectivo")).toBe(false);
    expect(Field.isCard("Billetera virtual")).toBe(false);
    expect(Field.isCard("")).toBe(false);
    expect(Field.isCard(undefined)).toBe(false);
  });

  it("el porcentaje del dólar tarjeta está definido en un solo lugar", () => {
    expect(DEFAULT_CARD_TAX).toBe(30);
  });
});
