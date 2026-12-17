import { Finance } from "../core/finance.js";
import { Goals } from "../core/goals.js";
import { Money } from "../core/money.js";
import { Store } from "../core/store.js";
import { Dates } from "../lib/dates.js";
import { html } from "../lib/html.js";
import { numberText } from "../lib/utils.js";
import { UI } from "../ui/components.js";
import { icon } from "../ui/icons.js";
import { subHead } from "./index.js";

export const PlanearViews = {
  metas() {
    const st = Store.state;
    const goalRows = st.goals.map(g => {
      const p = Goals.progress(g);
      const fmt = n => Money.format(n, g.currency);
      const parts = Goals.parts(g);
      const mixed = parts.length > 1 || parts.some(([, c]) => c !== g.currency);
      return html`<li class="card" style="padding:16px">
        <div class="card__head" style="margin-bottom:4px">
          <h3 class="card__title">${g.name}</h3>
          ${p.done ? html`<span class="badge">Cumplida</span>` : g.deadline && html`<span class="badge badge--muted">${Dates.formatShort(g.deadline)}</span>`}
        </div>
        <p class="small muted">${fmt(p.saved)} de ${fmt(g.target)} · ${Math.round(Math.min(p.pct, 100))}%</p>
        ${UI.meter(p.pct, `Progreso de ${g.name}`)}
        ${mixed && html`<p class="small muted goal-parts">Tenés ${parts.map(([n, c]) => Money.format(n, c)).join(" + ")}${Money.base !== "USD" && html` · dólar a ${Money.format(Money.rate(Money.base))}`}</p>`}
        <p class="small">${p.done ? "¡Llegaste a la meta!" : html`Faltan ${fmt(p.left)}${g.deadline && html`: ahorrá <strong>${fmt(p.perMonth)}</strong> por mes para llegar.`}`}</p>
        <div class="btn-row" style="margin-top:12px">
          <button type="button" class="btn btn--compact" data-action="contribute-goal" data-id="${g.id}">Sumar ahorro</button>
          <button type="button" class="btn btn--compact btn--ghost" data-action="edit-goal" data-id="${g.id}">Editar</button>
        </div>
      </li>`;
    });

    return html`
      ${subHead({ title: "Metas", subtitle: "Ahorrá en pesos, en dólares o en las dos monedas" })}
      <section class="card">
        <header class="card__head"><h2 class="card__title">Metas de ahorro</h2><button type="button" class="btn btn--primary btn--compact" data-action="new-goal">${icon("plus", 18)}Nueva meta</button></header>
        ${
          goalRows.length
            ? html`<ul class="list">${goalRows}</ul>`
            : UI.empty({
                iconName: "target",
                title: "Sin metas todavía",
                text: "Un viaje, un fondo de emergencia, algo que quieras comprar.",
              })
        }
      </section>`;
  },

  topes() {
    const st = Store.state;
    const spentByCat = new Map(
      Finance.totalsByCategory(Finance.expensesInMonth(Dates.monthKey(0))).map(x => [x.category.id, x.total]),
    );
    const budgetSum = Object.values(st.categoryBudgets).reduce((t, v) => t + v, 0);

    const budgetRows = st.categories.map(c => {
      const limit = st.categoryBudgets[c.id] ?? 0;
      const spent = spentByCat.get(c.id) ?? 0;
      const pct = limit ? (spent / limit) * 100 : 0;
      return html`<li class="item item--wrap">
        ${UI.avatar(c)}
        <div class="item__body" style="min-width:160px">
          <span class="item__title"><span>${c.name}</span>${limit > 0 && spent > limit && html`<span class="badge badge--soon">Excedido</span>`}</span>
          <span class="item__meta">${Money.format(spent)}${limit ? ` de ${Money.format(limit)}` : " · sin tope"}</span>
          ${limit > 0 && UI.meter(pct, `Tope de ${c.name}`)}
        </div>
        <label class="field budget-field"><span>Tope mensual</span>
          <input class="input" type="text" inputmode="decimal" autocomplete="off" id="budget-${c.id}" data-budget="${c.id}" value="${limit ? numberText(limit) : ""}" placeholder="Sin tope">
        </label>
      </li>`;
    });

    return html`
      ${subHead({ title: "Topes", subtitle: "Cuánto querés gastar como máximo en cada categoría" })}
      <section class="card">
        <header class="card__head"><h2 class="card__title">Topes por categoría</h2><span class="eyebrow">Este mes</span></header>
        ${st.settings.monthlyBudget > 0 && budgetSum > st.settings.monthlyBudget && html`<p class="banner small">La suma de los topes (${Money.format(budgetSum)}) supera tu presupuesto general (${Money.format(st.settings.monthlyBudget)}).</p>`}
        <ul class="list">${budgetRows}</ul>
      </section>`;
  },
};
