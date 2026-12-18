import { Money } from "./money.js";
import { Cloud } from "../sync/cloud.js";
import * as Split from "./split.js";
import { Store } from "./store.js";
import { Dates } from "../lib/dates.js";

/* =========================================================================
   6c. GASTOS COMPARTIDOS: quién puso cuánto y quién le paga a quién
   ========================================================================= */
/** La web de Numo, para invitar a usarla desde el resumen que se manda al grupo. */
export const APP_URL = "https://numo.net.ar";

/**
 * Datos para cobrar de cada miembro, en el orden en que se muestran. Las claves vienen de cuando
 * eran Mercado Pago, Venmo y Zelle: se mantienen para no tocar lo guardado ni la base (Supabase),
 * y cada una pasó a un campo más amplio.
 */
export const PAY_FIELDS = [
  { key: "mp", label: "Alias, CBU o CVU" },
  { key: "venmo", label: "PayPal o Venmo" },
  { key: "zelle", label: "Mail o celular" },
];

export const Shared = {
  find(id) {
    return Store.state.shared.find(x => x.id === id) ?? null;
  },
  name(ev, memberId) {
    return ev.members.find(m => m.id === memberId)?.name ?? "?";
  },
  /** Qué miembro sos vos: el que te tocó en un grupo compartido entre cuentas, o el primero. */
  me: ev => ev.cloud?.me ?? ev.members[0].id,
  /** ¿Sos el dueño? En un grupo que no se compartió entre cuentas, siempre. */
  isOwner: ev => !ev.cloud || ev.cloud.role === "owner",
  /** ¿Tu miembro tiene el nombre de siempre ("Yo"), el que se usa sin cuenta? */
  isPlaceholderName: name => /^\s*yo\s*$/i.test(String(name ?? "")),
  /**
   * Pone tu nombre de la cuenta en tu miembro de los grupos compartidos de los que sos dueño, así
   * los demás no ven "Yo". Solo cambia "Yo" o el nombre anterior de la cuenta (si lo cambiaste
   * desde Cuenta); un nombre que escribiste a mano en el grupo se respeta. Devuelve cuántos cambió.
   */
  applyMyName(state, name, previous = "") {
    const next = String(name ?? "")
      .trim()
      .slice(0, 30);
    if (!next) return 0;
    let changed = 0;
    for (const ev of state.shared) {
      if (ev.cloud?.role !== "owner") continue;
      const mine = ev.members.find(m => m.id === this.me(ev));
      if (!mine || mine.name === next) continue;
      if (this.isPlaceholderName(mine.name) || (previous && mine.name === previous)) {
        mine.name = next;
        changed++;
      }
    }
    return changed;
  },
  /** ¿Podés cambiar o borrar este gasto o pago? El dueño, todo; un invitado, solo lo que cargó él. */
  canEdit(ev, entry) {
    return this.isOwner(ev) || (Boolean(entry?.by) && entry.by === Cloud.userId);
  },
  /** Lo que se le agrega a un gasto o pago nuevo en un grupo compartido entre cuentas: quién lo cargó. */
  stamp: ev => (ev.cloud && Cloud.userId ? { by: Cloud.userId } : {}),
  /** Total del grupo en su moneda, con la cotización guardada en cada gasto. */
  total(ev) {
    return ev.items.reduce((t, it) => t + Split.itemTotal(it) * (it.currency === ev.currency ? 1 : it.rate || 0), 0);
  },
  /** Total por moneda original: { ARS: 120000, USD: 40 }. */
  totalsByCurrency(ev) {
    const out = {};
    for (const it of ev.items) out[it.currency] = (out[it.currency] ?? 0) + Split.itemTotal(it);
    return out;
  },
  balances: ev => Split.balances(ev),
  transfers: ev => Split.transfers(ev),
  isSettled: ev => Split.isSettled(ev),
  /** La última fecha con movimiento (el grupo, un gasto o un pago): los grupos pueden durar meses. */
  lastMove: ev =>
    [ev.date, ...(ev.items ?? []).map(it => it.date), ...(ev.payments ?? []).map(p => p.date)]
      .filter(Boolean)
      .sort()
      .at(-1) ?? "",
  currencies: ev => Split.currencies(ev),
  /**
   * Lo que te toca de todos los gastos, en la moneda del grupo, para anotarlo en tus gastos.
   * Los gastos del grupo no se convierten: lo de otra moneda se pasa recién acá, con la cotización
   * guardada si el gasto es de antes y tenía una, o con las de Ajustes.
   */
  myShareInGroupCurrency(ev) {
    const me = this.me(ev);
    return ev.items.reduce((t, it) => {
      const mine = Split.shares(it)[me] ?? 0;
      if (it.currency === ev.currency) return t + mine;
      return t + (it.rate > 0 ? mine * it.rate : Money.convert(mine, it.currency, ev.currency));
    }, 0);
  },
  /** Lo que te toca de todos los gastos, por moneda y sin convertir: { USD: 40, ARS: 12000 }. */
  myShareByCurrency(ev) {
    const me = this.me(ev);
    const out = {};
    for (const it of ev.items) {
      const mine = Split.shares(it)[me] ?? 0;
      if (mine > 0) out[it.currency] = (out[it.currency] ?? 0) + mine;
    }
    return out;
  },
  /** Tu saldo por moneda, solo las que no dan cero: { USD: 40, ARS: -12000 }. */
  myBalances(ev) {
    const row = this.balances(ev)[0];
    return Object.fromEntries(
      Object.entries(row.by)
        .map(([cur, c]) => [cur, c.balance])
        .filter(([, b]) => Math.abs(b) > Split.TOLERANCE),
    );
  },
  /** "Te deben US$ 40 y $ 12.000" / "Debés $ 5.000" / "Te deben US$ 40 y debés $ 12.000". */
  describe(byCurrency, { you = true } = {}) {
    const parts = Object.entries(byCurrency);
    if (!parts.length) return "A mano";
    const list = items => (items.length > 1 ? `${items.slice(0, -1).join(", ")} y ${items.at(-1)}` : items[0]);
    const pos = parts.filter(([, b]) => b > 0).map(([c, b]) => Money.format(b, c));
    const neg = parts.filter(([, b]) => b < 0).map(([c, b]) => Money.format(-b, c));
    const owed = pos.length ? `${you ? "Te deben" : "Le deben"} ${list(pos)}` : "";
    const owes = neg.length ? `${you ? (owed ? "debés" : "Debés") : owed ? "debe" : "Debe"} ${list(neg)}` : "";
    return [owed, owes].filter(Boolean).join(" y ");
  },
  summary(ev) {
    const name = id => this.name(ev, id);
    const totals = Object.entries(this.totalsByCurrency(ev)).map(([c, t]) => Money.format(t, c));
    const lines = [
      `${ev.name} · ${Dates.formatShort(ev.date)}`,
      `Total: ${totals.join(" + ") || Money.format(0, ev.currency)} entre ${ev.members.length} personas`,
      "",
    ];
    for (const it of ev.items) {
      const among = it.split.among;
      const who = among.length === ev.members.length ? "" : ` (entre ${among.map(name).join(", ")})`;
      const payers = it.payers.map(p => name(p.m)).join(" y ");
      lines.push(`• ${it.description}: ${Money.format(Split.itemTotal(it), it.currency)}, pagó ${payers}${who}`);
    }
    const transfers = this.transfers(ev);
    lines.push("", transfers.length ? "Para quedar a mano:" : "Estamos a mano.");
    for (const t of transfers)
      lines.push(`→ ${name(t.from)} le pasa ${Money.format(t.amount, t.currency)} a ${name(t.to)}`);
    lines.push("", `Hecho con Numo. Usala gratis: ${APP_URL}`);
    return lines.join("\n");
  },
};
