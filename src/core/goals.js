import { Dates } from "../lib/dates.js";
import { Money } from "./money.js";

/* =========================================================================
   METAS DE AHORRO: objetivo en pesos o en dólares, ahorro en las dos monedas
   ========================================================================= */
export const Goals = {
  /** Las monedas que se pueden elegir: la tuya (pesos, casi siempre) y el dólar. */
  currencies() {
    return Money.base === "USD" ? ["USD"] : [Money.base, "USD"];
  },
  /** Nombre corto para mostrar la moneda en los formularios. */
  currencyName(currency) {
    return { ARS: "Pesos", USD: "Dólares" }[currency] ?? currency;
  },
  /** Lo ahorrado en la moneda del objetivo: lo que tenés en pesos y en dólares, al dólar que elegiste. */
  savedIn(g, currency = g.currency) {
    const usd = Money.base === "USD" ? 0 : g.savedUsd || 0;
    return Money.convert(g.saved || 0, Money.base, currency) + Money.convert(usd, "USD", currency);
  },
  /** Cuánto llevás, cuánto falta y cuánto ahorrar por mes, todo en la moneda del objetivo. */
  progress(g, today = Dates.today()) {
    const saved = this.savedIn(g);
    const left = Math.max(0, g.target - saved);
    const months = g.deadline ? Math.max(1, Dates.diff(g.deadline, today) / 30.44) : 0;
    return {
      saved,
      left,
      pct: g.target > 0 ? (saved / g.target) * 100 : 0,
      perMonth: months ? left / months : 0,
      done: left === 0,
    };
  },
  /** Las partes del ahorro, para mostrar "$ 380.000 + US$ 300". Sin las que están en cero. */
  parts(g) {
    const out = [];
    if (g.saved > 0) out.push([g.saved, Money.base]);
    if (Money.base !== "USD" && g.savedUsd > 0) out.push([g.savedUsd, "USD"]);
    return out;
  },
};
