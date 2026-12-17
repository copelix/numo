import { Money } from "./money.js";
import { round2, shares } from "./split.js";

/* =========================================================================
   GASTOS COMPARTIDOS → TUS GASTOS
   En los grupos con "personal: auto", tu parte de cada gasto entra sola como gasto
   personal, en tu moneda principal, para que cuente en estadísticas y presupuestos
   sin cargarla dos veces. Si el gasto compartido cambia o se borra, el personal también.
   - El id es fijo ("sh-<grupo>-<gasto>"): otro dispositivo calcula el mismo y no se duplica.
   - La conversión usa la cotización guardada en el gasto compartido; si la moneda del grupo
     tampoco es la principal, el último paso usa las cotizaciones de Ajustes.
   - La categoría y el método de pago que cambies a mano en el gasto personal se respetan.
   ========================================================================= */
export const SharedPersonal = {
  id: (groupId, itemId) => `sh-${groupId}-${itemId}`,

  /** Tu parte de un gasto compartido, en tu moneda principal. */
  myShareInBase(ev, item, base) {
    const mine = shares(item)[ev.cloud?.me ?? ev.members[0].id] ?? 0;
    if (item.currency === base) return mine;
    const inGroup = item.currency === ev.currency ? mine : mine * (item.rate || 0);
    if (!inGroup && item.currency !== ev.currency) return Money.convert(mine, item.currency, base);
    return ev.currency === base ? inGroup : Money.convert(inGroup, ev.currency, base);
  },

  /** Lo que tendría que haber, gasto por gasto, según los grupos en automático. */
  wanted(state) {
    const base = state.settings.baseCurrency;
    const categories = new Set(state.categories.map(c => c.id));
    const fallback = categories.has("otros") ? "otros" : state.categories[0]?.id;
    const out = new Map();
    for (const ev of state.shared) {
      if (ev.personal !== "auto") continue;
      for (const item of ev.items) {
        const amount = round2(this.myShareInBase(ev, item, base));
        if (amount < 0.01) continue;
        out.set(this.id(ev.id, item.id), {
          description: `${item.description} · ${ev.name}`.slice(0, 80),
          amount,
          currency: base,
          date: item.date,
          categoryId: categories.has(ev.categoryId) ? ev.categoryId : fallback,
          shared: { group: ev.id, item: item.id },
          // Los del grupo de ejemplo son de ejemplo: se borran con él y no cuentan como datos tuyos
          ...(ev.demo ? { demo: true } : {}),
        });
      }
    }
    return out;
  },

  /** Deja los gastos personales vinculados como tienen que estar. Devuelve cuántos cambió. */
  sync(state) {
    const wanted = this.wanted(state);
    let changes = 0;
    state.expenses = state.expenses.filter(e => {
      if (!e.shared || wanted.has(e.id)) return true;
      changes++;
      return false;
    });
    for (const [id, w] of wanted) {
      const e = state.expenses.find(x => x.id === id);
      if (!e) {
        state.expenses.push({ id, ...w, paymentMethod: "", recurring: false });
        changes++;
        continue;
      }
      const same =
        e.description === w.description &&
        e.amount === w.amount &&
        e.currency === w.currency &&
        e.date === w.date &&
        Boolean(e.demo) === Boolean(w.demo);
      if (!same) {
        Object.assign(e, {
          description: w.description,
          amount: w.amount,
          currency: w.currency,
          date: w.date,
          shared: w.shared,
        });
        delete e.cardTax;
        if (w.demo) e.demo = true;
        else delete e.demo;
        changes++;
      }
    }
    return changes;
  },

  /**
   * Una sola vez por cuenta: prende "personal: auto" en los grupos a los que te sumaste con un link.
   * Antes quedaban apagados sin que pudieras elegirlo (el formulario para sumarse no lo ofrecía y
   * «Editar» es solo del dueño). Deja afuera los grupos donde anotaste tu parte a mano, para no
   * contarla dos veces. Devuelve cuántos prendió, o null si ya se hizo antes.
   */
  adoptJoined(state, groups = state.shared) {
    if (state.settings.sharedAutoJoined) return null;
    let count = 0;
    for (const ev of groups) {
      if (!ev.cloud || ev.cloud.role === "owner" || ev.personal === "auto" || ev.expenseId) continue;
      ev.personal = "auto";
      count++;
    }
    state.settings.sharedAutoJoined = true;
    return count;
  },

  /** Los gastos personales que vienen de un grupo. */
  linked(state, groupId) {
    return state.expenses.filter(e => e.shared?.group === groupId);
  },
};
