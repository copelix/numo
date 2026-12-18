import { UIState } from "../app/state.js";
import { Money } from "../core/money.js";
import { Shared } from "../core/shared.js";
import { SharedPersonal } from "../core/shared-personal.js";
import { itemTotal, SPLIT_MODES, shares, TOLERANCE } from "../core/split.js";
import { Store } from "../core/store.js";
import { Dates } from "../lib/dates.js";
import { attrs, html } from "../lib/html.js";
import { capitalize } from "../lib/utils.js";
import { UI } from "../ui/components.js";
import { icon } from "../ui/icons.js";
import { SharedUI } from "../ui/shared-ui.js";
import { subHead, Views } from "./index.js";

export const CompartidosViews = {
  /* ---------- Gastos compartidos ---------- */
  compartidos() {
    const st = Store.state;
    const settled = new Map(st.shared.map(ev => [ev.id, Shared.isSettled(ev)]));
    // Un grupo no se cierra al quedar a mano (puede durar meses): van primero los que se movieron hace menos
    const list = [...st.shared].sort((a, b) => Shared.lastMove(b).localeCompare(Shared.lastMove(a)));
    const status = ev => {
      if (settled.get(ev.id)) return html`<span class="badge badge--muted">Al día</span>`;
      const mine = Shared.myBalances(ev);
      if (!Object.keys(mine).length) return html`<span class="badge badge--muted">A mano</span>`;
      const owes = Object.values(mine).some(b => b < 0);
      return html`<span class="badge${owes ? " badge--soon" : ""}">${Shared.describe(mine)}</span>`;
    };
    const totals = ev =>
      Object.entries(Shared.totalsByCurrency(ev))
        .map(([c, t]) => Money.format(t, c))
        .join(" + ") || Money.format(0, ev.currency);
    return html`
      ${UI.pageHead({
        title: "Gastos compartidos",
        subtitle: "Anotá quién pagó qué y Numo calcula quién le paga a quién",
        actions: html`<button type="button" class="btn btn--primary" data-action="new-shared">${icon("plus", 18)}Nuevo</button>`,
      })}
      ${
        list.length
          ? html`<ul class="list">${list.map(
              ev => html`<li><button type="button" class="item item--button" data-action="open-shared" data-id="${ev.id}">
            <span class="avatar" aria-hidden="true">${icon("users")}</span>
            <span class="item__body">
              <span class="item__title"><span>${ev.name}</span>${status(ev)}</span>
              <span class="item__meta">${Dates.formatShort(Shared.lastMove(ev))} · ${ev.members.length} personas · ${ev.items.length} ${ev.items.length === 1 ? "gasto" : "gastos"}</span>
            </span>
            <span class="item__end"><span class="item__amount">${totals(ev)}</span></span>
          </button></li>`,
            )}</ul>`
          : html`<div class="card">${UI.empty({
              iconName: "users",
              title: "Nada compartido todavía",
              text: "El asado, el viaje, la cancha… Cargá quién pagó qué y Numo te dice quién le debe a quién, listo para mandar al grupo.",
              action: html`<button type="button" class="btn btn--primary" data-action="new-shared">Empezar una cuenta</button>`,
            })}</div>`
      }`;
  },

  /** Quiénes del grupo se sumaron con su cuenta (y el dueño puede sacarlos). */
  groupAccounts(ev, me, owner) {
    const day = iso =>
      iso ? new Date(iso).toLocaleDateString("es-AR", { day: "numeric", month: "short" }).replace(".", "") : "";
    return html`<section class="card section">
      <header class="card__head"><h2 class="card__title">Quiénes están</h2>${owner && html`<button type="button" class="btn btn--compact" data-action="invite-group" data-id="${ev.id}">Invitar</button>`}</header>
      <ul class="list">${ev.members.map(m => {
        const account = ev.cloud.accounts.find(a => a.member === m.id);
        const status = !account
          ? "Todavía no se sumó"
          : account.role === "owner"
            ? "Dueño del grupo"
            : `Se sumó el ${day(account.joined)}`;
        return html`<li class="item">
          <span class="avatar" aria-hidden="true">${icon(account ? "users" : "plus")}</span>
          <span class="item__body"><span class="item__title"><span>${m.name}${m.id === me && " (vos)"}</span></span><span class="item__meta">${status}</span></span>
          ${
            owner &&
            account?.role === "guest" &&
            html`<button type="button" class="btn btn--compact btn--ghost" data-action="remove-shared-account" data-id="${account.user}" data-event="${ev.id}" aria-label="Sacar a ${m.name} del grupo">Sacar</button>`
          }
        </li>`;
      })}</ul>
      ${owner && html`<p class="small muted section">Quien no se sumó igual cuenta para dividir: lo cargás vos. Si alguien abre el link, elige quién es.</p>`}
    </section>`;
  },

  compartido() {
    const ev = Shared.find(UIState.sharedId);
    if (!ev) return Views.compartidos();
    const me = Shared.me(ev);
    const owner = Shared.isOwner(ev);
    const name = id => Shared.name(ev, id);
    const rows = Shared.balances(ev);
    const transfers = Shared.transfers(ev);
    const settled = Shared.isSettled(ev);
    const currencies = Shared.currencies(ev);
    const multi = currencies.length > 1;
    const totals = Object.entries(Shared.totalsByCurrency(ev))
      .map(([c, t]) => Money.format(t, c))
      .join(" + ");
    const myShare = Shared.myShareInGroupCurrency(ev);
    const myExpense = ev.expenseId && Store.state.expenses.find(e => e.id === ev.expenseId);
    const linked = SharedPersonal.linked(Store.state, ev.id);
    const byCurrency = row =>
      Object.fromEntries(
        Object.entries(row.by)
          .map(([c, x]) => [c, x.balance])
          .filter(([, b]) => Math.abs(b) > TOLERANCE),
      );
    return html`
      ${subHead({
        title: ev.name,
        subtitle: `${capitalize(Dates.formatLong(ev.date))} · ${ev.members.length} personas${totals ? ` · total ${totals}` : ""}${ev.cloud ? (owner ? " · compartido" : ` · te sumaste como ${name(me)}`) : ""}`,
        actions: html`${
          !ev.cloud &&
          !ev.demo &&
          html`<button type="button" class="btn" data-action="share-group" data-id="${ev.id}">${icon("users", 18)}Compartir</button>`
        }${
          ev.cloud &&
          owner &&
          html`<button type="button" class="btn btn--primary" data-action="invite-group" data-id="${ev.id}">${icon("users", 18)}Invitar</button>`
        }${owner && html`<button type="button" class="btn" data-action="edit-shared" data-id="${ev.id}">Editar</button>`}${
          ev.cloud &&
          !owner &&
          html`<button type="button" class="btn" data-action="edit-shared-member" data-id="${me}" data-event="${ev.id}">Mis datos para cobrar</button>
          <button type="button" class="btn btn--ghost" data-action="leave-group" data-id="${ev.id}">Salir del grupo</button>`
        }`,
        back: ["compartidos", "Compartidos"],
      })}
      <div class="people section" aria-label="Personas: tocá una para cargar sus datos para pagarle">${ev.members.map(
        m =>
          html`<button type="button" class="person person--button" data-action="edit-shared-member" data-id="${m.id}" data-event="${ev.id}" title="${m.id === me ? "Tus datos para cobrar" : `Datos para pagarle a ${m.name}`}">${m.name}${m.id === me && " (vos)"}${m.pay && html` ${icon("card", 14)}`}</button>`,
      )}</div>
      <div class="grid grid--wide section">
        <section class="card">
          <header class="card__head"><h2 class="card__title">Quién pagó qué</h2><button type="button" class="btn btn--primary btn--compact" data-action="add-shared-item" data-id="${ev.id}">${icon("plus", 18)}Agregar</button></header>
          ${
            ev.items.length
              ? html`<ul class="list">${ev.items.map(it => {
                  const among = it.split.among;
                  const mine = shares(it)[me] ?? 0;
                  const how =
                    it.split.mode === "equal"
                      ? among.length === ev.members.length
                        ? "entre todos"
                        : `entre ${among.map(name).join(", ")}`
                      : `${SPLIT_MODES[it.split.mode].toLowerCase()} entre ${among.map(name).join(", ")}`;
                  const extras = [it.tip && `propina ${it.tip}%`, it.tax && `tax ${it.tax}%`]
                    .filter(Boolean)
                    .join(" y ");
                  return html`<li><button type="button" class="item item--button" data-action="edit-shared-item" data-id="${it.id}" data-event="${ev.id}">
                <span class="item__body">
                  <span class="item__title"><span>${it.description}</span></span>
                  <span class="item__meta">Pagó ${it.payers.map(p => name(p.m)).join(" y ")} · ${how}${extras && ` · ${extras}`}</span>
                </span>
                <span class="item__end"><span class="item__amount">${Money.format(itemTotal(it), it.currency)}</span>${mine > 0 && html`<span class="small muted">te toca ${Money.format(mine, it.currency)}</span>`}</span>
              </button></li>`;
                })}</ul>`
              : UI.empty({
                  iconName: "receipt",
                  title: "Todavía no hay gastos",
                  text: "Agregá lo que pagó cada uno: la carne, las bebidas, la nafta…",
                })
          }
        </section>
        <section class="card">
          <header class="card__head"><h2 class="card__title">Para quedar a mano</h2>${settled && html`<span class="badge badge--muted">Al día</span>`}</header>
          ${
            ev.items.length === 0
              ? html`<p class="small muted">Cuando cargues gastos, acá aparece quién le paga a quién.</p>`
              : transfers.length
                ? html`<ul class="list">${transfers.map(t => {
                    const to = ev.members.find(m => m.id === t.to);
                    return html`<li class="item item--wrap">
                  <span class="avatar" aria-hidden="true">${icon("swap")}</span>
                  <span class="item__body"><span class="item__title"><span>${name(t.from)} → ${name(t.to)}</span></span>
                    <span class="item__meta">${t.from === me ? "Le pagás vos" : t.to === me ? "Te paga a vos" : "Entre ellos"}</span></span>
                  <span class="item__end"><span class="item__amount">${Money.format(t.amount, t.currency)}</span></span>
                  <div class="transfer__actions">
                    ${t.from === me && SharedUI.payDetails(to)}
                    <button type="button" class="btn btn--compact" data-action="shared-pay" data-id="${ev.id}" data-from="${t.from}" data-to="${t.to}" data-amount="${t.amount}" data-currency="${t.currency}">Registrar pago</button>
                  </div>
                </li>`;
                  })}</ul>`
                : html`<p>Están todos a mano.</p><p class="small muted">El grupo sigue abierto: podés seguir agregando gastos y se vuelve a calcular quién le paga a quién.</p>`
          }
          <ul class="mini-list mini-list--balances" aria-label="Saldo de cada uno">${rows.map(r => {
            const b = byCurrency(r);
            const neg = Object.values(b).some(x => x < 0);
            const pos = Object.values(b).some(x => x > 0);
            return html`<li>
            <span>${r.name}${r.id === me && " (vos)"}</span>
            <span class="delta ${pos && !neg ? "delta--good" : neg && !pos ? "delta--bad" : ""}">${Object.keys(b).length ? Shared.describe(b, { you: r.id === me }) : "a mano"}</span>
            <small>${
              Object.entries(r.by)
                .filter(([, c]) => c.paid || c.share)
                .map(([cur, c]) => `Puso ${Money.format(c.paid, cur)} y le toca ${Money.format(c.share, cur)}`)
                .join(" · ") || "Sin gastos"
            }</small></li>`;
          })}</ul>
          ${
            ev.personal === "auto"
              ? html`<p class="small muted section">${
                  linked.length
                    ? `Tu parte entra sola en tus gastos: ${linked.length} ${linked.length === 1 ? "gasto" : "gastos"}, ${Money.format(
                        linked.reduce((t, e) => t + e.amount, 0),
                        Store.state.settings.baseCurrency,
                      )} en total.`
                    : "Tu parte va a entrar sola en tus gastos."
                } Se cambia o se borra junto con el gasto del grupo.</p>`
              : myExpense
                ? html`<p class="small muted section">Anotaste tu parte a mano. Con «Pasar a automático», cada gasto del grupo suma tu parte por separado y se actualiza solo.</p>`
                : html`<p class="small muted section">Tu parte de este grupo no entra en tus gastos. Con «Sumar mi parte a mis gastos», cada gasto del grupo suma tu parte con su fecha y se actualiza solo.</p>`
          }
          <div class="btn-row section">
            <button type="button" class="btn btn--primary" data-action="share-shared" data-id="${ev.id}"${attrs({ disabled: !ev.items.length })}>Mandar al grupo</button>
            ${
              ev.personal === "auto"
                ? ""
                : myExpense
                  ? html`<button type="button" class="btn" data-action="edit-expense" data-id="${myExpense.id}">Ver mi gasto</button>
                    <button type="button" class="btn" data-action="shared-auto" data-id="${ev.id}">Pasar a automático</button>`
                  : html`<button type="button" class="btn" data-action="shared-auto" data-id="${ev.id}">Sumar mi parte a mis gastos</button>
                    <button type="button" class="btn" data-action="shared-mine" data-id="${ev.id}"${attrs({ disabled: myShare < 0.5 })}>Anotar mi parte (${Money.format(myShare, ev.currency)})</button>`
            }
            ${multi && html`<button type="button" class="btn" data-action="shared-convert" data-id="${ev.id}"${attrs({ disabled: settled })}>Pasar todo a una moneda</button>`}
            ${ev.items.length > 0 && html`<button type="button" class="btn" data-action="shared-pay" data-id="${ev.id}">Registrar un pago</button>`}
            ${transfers.length > 0 && html`<button type="button" class="btn btn--ghost" data-action="settle-shared" data-id="${ev.id}">Marcar saldado</button>`}
          </div>
        </section>
      </div>
      ${ev.cloud && CompartidosViews.groupAccounts(ev, me, owner)}
      ${
        ev.payments.length > 0 &&
        html`<section class="card section">
        <header class="card__head"><h2 class="card__title">Pagos registrados</h2></header>
        <ul class="list">${[...ev.payments]
          .sort((a, b) => b.date.localeCompare(a.date))
          .map(
            p => html`<li class="item">
          <span class="avatar" aria-hidden="true">${icon(p.kind === "convert" ? "repeat" : "swap")}</span>
          <span class="item__body">
            <span class="item__title"><span>${p.kind === "convert" ? `Todo pasado a ${p.target}` : `${name(p.from)} → ${name(p.to)}`}</span></span>
            <span class="item__meta">${Dates.formatShort(p.date)}${
              p.kind === "convert"
                ? ` · ${Object.entries(p.rates)
                    .map(([c, r]) => `1 ${c} = ${Money.format(r, p.target)}`)
                    .join(", ")}`
                : p.note && ` · ${p.note}`
            }</span>
          </span>
          ${p.kind !== "convert" && html`<span class="item__end"><span class="item__amount">${Money.format(p.amount, p.currency)}</span></span>`}
          ${
            Shared.canEdit(ev, p) &&
            html`<button type="button" class="btn btn--compact btn--ghost" data-action="remove-shared-payment" data-id="${p.id}" data-event="${ev.id}" aria-label="Sacar este pago">Sacar</button>`
          }
        </li>`,
          )}</ul>
      </section>`
      }`;
  },
};
