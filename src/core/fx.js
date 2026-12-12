import { Dates } from "../lib/dates.js";
import { Storage } from "../lib/storage.js";

/* =========================================================================
   COTIZACIONES PARA GASTOS COMPARTIDOS
   Se piden una vez, al cargar el gasto, y se guardan en el gasto: nunca se
   recalcula lo viejo con la cotización de hoy.
   - Peso ↔ dólar: ArgentinaDatos, del día del gasto y del tipo de dólar del
     grupo (MEP por defecto, blue, oficial o tarjeta).
   - Dólar ↔ euro, real, peso mexicano y libra: Frankfurter (Banco Central Europeo).
   - Otras monedas, o sin conexión y sin nada guardado: se escribe a mano.
   Sin conexión se usa la última cotización guardada en este dispositivo y se avisa.
   ========================================================================= */
export const FX = {
  ARGENTINA_DATOS: "https://api.argentinadatos.com/v1/cotizaciones/dolares",
  FRANKFURTER: "https://api.frankfurter.dev/v1",
  CACHE_KEY: "numo:fx",
  DOLAR_TYPES: { bolsa: "MEP", blue: "Blue", oficial: "Oficial", tarjeta: "Tarjeta" },
  /** Monedas que Frankfurter conoce (además del dólar). */
  ECB: ["EUR", "BRL", "MXN", "GBP"],

  /** ¿Se puede buscar sola la cotización entre estas dos monedas? */
  supported(from, to) {
    const ok = c => c === "USD" || c === "ARS" || this.ECB.includes(c);
    return from === to || (ok(from) && ok(to));
  },

  /**
   * Cuántas unidades de `to` vale 1 unidad de `from` en la fecha (AAAA-MM-DD).
   * Devuelve { rate, source, date, cached } o null si no hay cómo saberlo.
   */
  async quote(from, to, date, { dolar = "bolsa", fetcher = globalThis.fetch } = {}) {
    if (from === to) return { rate: 1, source: "", date, cached: false };
    if (!this.supported(from, to)) return null;
    const key = `${from}>${to}|${dolar}`;
    try {
      const [a, b] = await Promise.all([
        this.perDollar(from, date, dolar, fetcher),
        this.perDollar(to, date, dolar, fetcher),
      ]);
      const rate = b.value / a.value;
      if (!(rate > 0) || !Number.isFinite(rate)) throw new Error("cotización inválida");
      const result = {
        rate: Math.round(rate * 1e6) / 1e6,
        source: [a.source, b.source].filter(Boolean).join(" y "),
        date: [a.date, b.date].filter(Boolean).sort()[0] ?? date,
        cached: false,
      };
      this.remember(key, result);
      return result;
    } catch {
      const saved = this.cache()[key];
      return saved ? { ...saved, cached: true } : null;
    }
  },

  /** Unidades de una moneda por 1 dólar, con su fuente y la fecha real del dato. */
  async perDollar(currency, date, dolar, fetcher) {
    if (currency === "USD") return { value: 1, source: "", date: "" };
    if (currency === "ARS") {
      // Si ese día todavía no tiene dato (o es muy reciente), se usa el último de los días anteriores
      for (let back = 0; back < 5; back++) {
        const day = Dates.addDays(date, -back);
        const [y, m, d] = day.split("-");
        const res = await fetcher(`${this.ARGENTINA_DATOS}/${dolar}/${y}/${m}/${d}`);
        if (res.status === 404) continue;
        if (!res.ok) throw new Error(`ArgentinaDatos ${res.status}`);
        const json = await res.json();
        const value = Number(json?.venta);
        if (!(value > 0)) throw new Error("sin venta");
        return {
          value,
          source: `ArgentinaDatos (dólar ${this.DOLAR_TYPES[dolar] ?? dolar})`,
          date: String(json.fecha ?? day),
        };
      }
      throw new Error("ArgentinaDatos sin datos");
    }
    // Frankfurter devuelve el último día hábil si la fecha cae en fin de semana o feriado
    const res = await fetcher(`${this.FRANKFURTER}/${date}?base=USD&symbols=${currency}`);
    if (!res.ok) throw new Error(`Frankfurter ${res.status}`);
    const json = await res.json();
    const value = Number(json?.rates?.[currency]);
    if (!(value > 0)) throw new Error("sin cotización");
    return { value, source: "Frankfurter (BCE)", date: String(json.date ?? date) };
  },

  cache() {
    const saved = Storage.read(this.CACHE_KEY);
    return saved && typeof saved === "object" ? saved : {};
  },
  remember(key, { rate, source, date }) {
    Storage.write(this.CACHE_KEY, { ...this.cache(), [key]: { rate, source, date } });
  },
};
