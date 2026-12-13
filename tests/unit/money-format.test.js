import { describe, expect, it } from "vitest";
import { Money } from "../../src/core/money.js";

const clean = s => s.replace(/\s/g, " ");

describe("Money.format: cero o dos decimales, nunca uno", () => {
  it("un monto con centavos sale siempre con dos decimales", () => {
    expect(clean(Money.format(780794.1, "ARS"))).toBe("$ 780.794,10");
    expect(clean(Money.format(12.5, "ARS"))).toBe("$ 12,50");
    expect(clean(Money.format(0.05, "ARS"))).toBe("$ 0,05");
  });
  it("un monto redondo sale sin decimales", () => {
    expect(clean(Money.format(675000, "ARS"))).toBe("$ 675.000");
    expect(clean(Money.format(0, "ARS"))).toBe("$ 0");
    expect(clean(Money.format(10.001, "ARS"))).toBe("$ 10");
  });
  it("los negativos y otras monedas siguen la misma regla", () => {
    expect(clean(Money.format(-1500.7, "ARS"))).toBe("-$ 1.500,70");
    expect(clean(Money.format(99.9, "USD"))).toContain("99,90");
    expect(clean(Money.format(1500.7, "CLP"))).not.toContain(",");
  });
});
