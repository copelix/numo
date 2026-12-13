import { INCOME_SOURCES } from "../config.js";
import { Finance } from "./finance.js";
import { PaymentMethods } from "./payment-methods.js";
import { categoryFor } from "./sheet-import.js";
import { nextOnOrAfter, Schema } from "./schema.js";
import { Store } from "./store.js";

/* =========================================================================
   13. IMPORTAR Y EXPORTAR: armar y leer los archivos (sin pantallas).
   Descargar, preguntar y avisar está en app/transfer.js.
   ========================================================================= */
export const FileData = {
  CSV_COLUMNS: [
    "tipo",
    "nombre",
    "monto",
    "moneda",
    "fecha",
    "categoria",
    "metodo_pago",
    "frecuencia",
    "estado",
    "notas",
    "recurrente",
  ],

  /** CSV en el formato que Numo vuelve a importar directo: todo en una tabla, separado con punto y coma. */
  csv(data) {
    const st = data;
    const amount = n => String(n).replace(".", ",");
    const cell = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ...st.subscriptions.map(s => [
        "suscripcion",
        s.name,
        amount(s.amount),
        s.currency,
        s.nextDate,
        Finance.category(s.categoryId).name,
        s.paymentMethod,
        s.frequency,
        s.status,
        s.notes,
        "",
      ]),
      ...st.expenses.map(e => [
        "gasto",
        e.description,
        amount(e.amount),
        e.currency,
        e.date,
        Finance.category(e.categoryId).name,
        e.paymentMethod,
        "",
        "",
        "",
        e.recurring ? "si" : "no",
      ]),
      ...st.incomes.map(i => [
        "ingreso",
        i.description,
        amount(i.amount),
        i.currency,
        i.date,
        Finance.incomeSource(i.sourceId).name,
        "",
        "",
        "",
        "",
        i.recurring ? "si" : "no",
      ]),
    ];
    const csv = [this.CSV_COLUMNS, ...rows].map(r => r.map(cell).join(";")).join("\r\n");
    return `\ufeff${csv}`;
  },

  /** Parser de CSV con comillas; detecta solo si el separador es coma o punto y coma. */
  parseCSV(text) {
    const firstLine = text.split(/\r?\n/, 1)[0];
    const delimiter = (firstLine.match(/;/g) ?? []).length > (firstLine.match(/,/g) ?? []).length ? ";" : ",";
    const rows = [];
    let row = [],
      cell = "",
      quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === delimiter) {
        row.push(cell);
        cell = "";
      } else if (char === "\n" || char === "\r") {
        if (char === "\r" && text[i + 1] === "\n") i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
      } else cell += char;
    }
    if (cell || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows.filter(r => r.some(v => v.trim()));
  },

  /** El CSV que exporta Numo tiene las columnas "tipo", "monto" y "nombre": se importa directo, sin asistente. */
  isNumoCSV(rows) {
    const header = (rows[0] ?? []).map(h => h.trim().toLowerCase());
    return header.includes("tipo") && header.includes("monto") && header.includes("nombre");
  },

  /** Lee una copia de seguridad JSON de Numo; si no lo es, avisa con un error. */
  readBackup(text) {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || !(data.subscriptions || data.subs || data.expenses || data.exps))
      throw new Error("Formato no reconocido");
    return data;
  },

  /** Suma las filas del CSV de Numo a los datos. Devuelve cuántas entraron y cuántas se omitieron. */
  importCSV(text) {
    const [header, ...rows] = this.parseCSV(text);
    if (!header) throw new Error("CSV vacío");
    const index = Object.fromEntries(header.map((h, i) => [h.trim().toLowerCase(), i]));
    const get = (row, column) => String(row[index[column]] ?? "").trim();
    let added = 0,
      skipped = 0;

    Store.commit(state => {
      const ctx = { ids: new Set(), fallback: Finance.defaultCategoryId() };
      const categoryId = name => categoryFor(state, name, ctx.fallback);
      for (const row of rows) {
        const type = get(row, "tipo").toLowerCase();
        if (type === "ingreso") {
          const source = INCOME_SOURCES.find(x => x.name.toLowerCase() === get(row, "categoria").toLowerCase());
          const income = Schema.income({
            description: get(row, "nombre"),
            amount: get(row, "monto"),
            date: get(row, "fecha"),
            currency: get(row, "moneda").toUpperCase() || state.settings.baseCurrency,
            sourceId: source?.id ?? "otros",
            recurring: /^(si|sí|true|1)$/i.test(get(row, "recurrente")),
          });
          if (income) {
            state.incomes.push(income);
            added++;
          } else skipped++;
          continue;
        }
        const common = {
          amount: get(row, "monto"),
          currency: get(row, "moneda").toUpperCase() || state.settings.baseCurrency,
          paymentMethod: get(row, "metodo_pago"),
        };
        PaymentMethods.remember(state, common.paymentMethod);
        const catId = categoryId(get(row, "categoria"));
        ctx.ids = new Set(state.categories.map(c => c.id));
        const item =
          type === "suscripcion"
            ? Schema.subscription(
                {
                  ...common,
                  name: get(row, "nombre"),
                  nextDate: get(row, "fecha"),
                  frequency: get(row, "frecuencia"),
                  status: get(row, "estado"),
                  notes: get(row, "notas"),
                  categoryId: catId,
                },
                ctx,
              )
            : Schema.expense(
                {
                  ...common,
                  description: get(row, "nombre"),
                  date: get(row, "fecha"),
                  recurring: /^(si|sí|true|1)$/i.test(get(row, "recurrente")),
                  categoryId: catId,
                },
                ctx,
              );
        if (!item) {
          skipped++;
          continue;
        }
        if (type === "suscripcion") {
          item.nextDate = nextOnOrAfter(item.nextDate, item.frequency, item.anchorDay);
          state.subscriptions.push(item);
        } else state.expenses.push(item);
        added++;
      }
      Finance.settle();
    });
    return { added, skipped };
  },
};
