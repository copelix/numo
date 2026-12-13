import { Money } from "./money.js";
import { Cloud } from "../sync/cloud.js";
import * as Split from "./split.js";
import { Store } from "./store.js";
import { Dates } from "../lib/dates.js";
import { html } from "../lib/html.js";
import { $ } from "../lib/utils.js";
import { Modal } from "../ui/modal.js";
import { Toast } from "../ui/toast.js";

/* =========================================================================
   6c. GASTOS COMPARTIDOS: quién puso cuánto y quién le paga a quién
   ========================================================================= */
/** La web de Numo, para invitar a usarla desde el resumen que se manda al grupo. */
export const APP_URL = "https://numo-finanzas.netlify.app";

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
  /** Los datos para pagarle a alguien, con un botón para copiar cada uno. */
  payDetailsHTML(member) {
    const labels = { mp: "Mercado Pago", venmo: "Venmo", zelle: "Zelle" };
    const entries = Object.entries(member?.pay ?? {});
    if (!entries.length) return "";
    return html`<ul class="pay-details">${entries.map(
      ([k, v]) => html`<li><span class="small muted">${labels[k]}</span><span class="pay-details__value">${v}</span>
        <button type="button" class="btn btn--compact" data-action="copy-text" data-id="${v}" aria-label="Copiar ${labels[k]} de ${member.name}">Copiar</button></li>`,
    )}</ul>`;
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
  /** Compartir el resumen: menú del celular si se puede; si no, copiar; si no, mostrarlo para copiar a mano. */
  async share(id) {
    const ev = this.find(id);
    if (!ev) return;
    const text = this.summary(ev);
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ text });
        return;
      }
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(text);
      Toast.show("Copiamos el resumen: pegalo en el grupo de WhatsApp.");
      return;
    } catch {
      /* sin portapapeles: se muestra para copiar a mano */
    }
    Modal.open({
      title: "Resumen para compartir",
      description: "Copialo y pegalo en el grupo.",
      body: html`<textarea class="input" rows="12" readonly id="share-text" style="width:100%;font-family:var(--mono);font-size:13px">${text}</textarea>`,
      actions: [{ value: "cancel", label: "Listo", variant: "primary" }],
      onReady: form => {
        const t = $("#share-text", form);
        t.focus();
        t.select();
      },
    });
  },
};
