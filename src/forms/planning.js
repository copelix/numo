import { Goals } from "../core/goals.js";
import { Money } from "../core/money.js";
import { Store } from "../core/store.js";
import { Dates } from "../lib/dates.js";
import { html } from "../lib/html.js";
import { isHexColor, toNumber, uid } from "../lib/utils.js";
import { Field } from "../ui/fields.js";
import { Modal } from "../ui/modal.js";
import { Toast } from "../ui/toast.js";

export const PlanningForms = {
  goal(id) {
    const existing = id ? Store.state.goals.find(g => g.id === id) : null;
    if (id && !existing) return;
    const g = existing ?? { name: "", target: "", currency: Money.base, saved: "", savedUsd: "", deadline: "" };
    const currencies = Goals.currencies();
    const both = currencies.length > 1;
    Modal.open({
      title: existing ? "Editar meta" : "Nueva meta de ahorro",
      body: html`<div class="form-grid">
        ${Field.input({ label: "Nombre", name: "name", value: g.name, required: true, maxlength: 60, placeholder: "Viaje, fondo de emergencia…", full: true })}
        ${Field.number({ label: "Objetivo", name: "target", value: g.target, required: true, min: "1" })}
        ${
          both
            ? Field.select({
                label: "Moneda del objetivo",
                name: "currency",
                value: g.currency,
                options: currencies.map(c => [c, Goals.currencyName(c)]),
              })
            : html`<input type="hidden" name="currency" value="${currencies[0]}">`
        }
        ${Field.number({ label: both ? `Ahorrado en ${Goals.currencyName(Money.base).toLowerCase()}` : "Ahorrado hasta ahora", name: "saved", value: g.saved || "" })}
        ${both && Field.number({ label: "Ahorrado en dólares", name: "savedUsd", value: g.savedUsd || "" })}
        ${Field.input({ label: "Fecha límite (opcional)", name: "deadline", type: "date", value: g.deadline, full: true, min: Dates.today() })}
        ${both && html`<p class="small muted field--full">Si ahorrás en las dos monedas, las sumamos al dólar que elegiste en Tipos de cambio.</p>`}
      </div>`,
      onDelete:
        existing &&
        (() =>
          Store.commitWithUndo(`Eliminaste la meta “${existing.name}”.`, state => {
            state.goals = state.goals.filter(x => x.id !== id);
          })),
      onSubmit: data => {
        const savedUsd = both ? Math.max(0, toNumber(data.savedUsd)) : 0;
        const values = {
          name: data.name.trim(),
          target: toNumber(data.target),
          currency: currencies.includes(data.currency) ? data.currency : Money.base,
          saved: Math.max(0, toNumber(data.saved)),
          deadline: data.deadline,
        };
        Store.commit(state => {
          const goal = existing ? state.goals.find(x => x.id === id) : { id: uid() };
          Object.assign(goal, values);
          if (savedUsd > 0) goal.savedUsd = savedUsd;
          else delete goal.savedUsd;
          delete goal.demo;
          if (!existing) state.goals.push(goal);
        });
      },
    });
  },

  contribution(id) {
    const goal = Store.state.goals.find(g => g.id === id);
    if (!goal) return;
    const currencies = Goals.currencies();
    const p = Goals.progress(goal);
    Modal.open({
      title: `Sumar a “${goal.name}”`,
      description: `Llevás ${Money.format(p.saved, goal.currency)} de ${Money.format(goal.target, goal.currency)}.`,
      submitLabel: "Sumar",
      body: html`<div class="form-grid">
        ${Field.number({ label: "Monto", name: "amount", required: true, min: "0.01", full: currencies.length === 1 })}
        ${
          currencies.length > 1 &&
          Field.select({
            label: "Moneda",
            name: "currency",
            value: goal.currency,
            options: currencies.map(c => [c, Goals.currencyName(c)]),
          })
        }
      </div>`,
      onSubmit: data => {
        const amount = toNumber(data.amount);
        const usd = currencies.length > 1 && data.currency === "USD";
        Store.commit(state => {
          const g = state.goals.find(x => x.id === id);
          if (usd) g.savedUsd = (g.savedUsd || 0) + amount;
          else g.saved += amount;
        });
        const updated = Store.state.goals.find(g => g.id === id);
        Toast.show(
          Goals.progress(updated).done
            ? `¡Llegaste a la meta “${updated.name}”!`
            : `Sumaste ${Money.format(amount, usd ? "USD" : Money.base)}.`,
        );
      },
    });
  },

  category(id) {
    const st = Store.state;
    const existing = id ? st.categories.find(c => c.id === id) : null;
    if (id && !existing) return;
    const c = existing ?? { name: "", icon: "🏷️", color: "#63a1ff" };
    const canDelete = existing && st.categories.length > 1;
    Modal.open({
      title: existing ? "Editar categoría" : "Nueva categoría",
      body: html`<div class="form-grid">
        ${Field.input({ label: "Nombre", name: "name", value: c.name, required: true, maxlength: 40, full: true })}
        ${Field.input({ label: "Ícono (un emoji)", name: "icon", value: c.icon, required: true, maxlength: 8 })}
        ${Field.input({ label: "Color", name: "color", type: "color", value: c.color })}
      </div>`,
      onDelete:
        canDelete &&
        (() => {
          const fallback =
            st.categories.find(x => x.id !== id && x.id === "otros") ?? st.categories.find(x => x.id !== id);
          Store.commitWithUndo(`Eliminaste “${existing.name}”. Sus movimientos pasaron a ${fallback.name}.`, state => {
            state.categories = state.categories.filter(x => x.id !== id);
            for (const item of [...state.subscriptions, ...state.expenses])
              if (item.categoryId === id) item.categoryId = fallback.id;
            delete state.categoryBudgets[id];
          });
        }),
      onSubmit: data => {
        const values = {
          name: data.name.trim(),
          icon: data.icon.trim() || "🏷️",
          color: isHexColor(data.color) ? data.color : "#9c9c9d",
        };
        Store.commit(state => {
          if (existing)
            Object.assign(
              state.categories.find(x => x.id === id),
              values,
            );
          else state.categories.push({ id: uid(), ...values });
        });
      },
    });
  },
};
