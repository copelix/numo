import { App } from "../app/app.js";
import { Router } from "../app/router.js";
import { UIState } from "../app/state.js";
import { Finance } from "../core/finance.js";
import { FX } from "../core/fx.js";
import { Money } from "../core/money.js";
import { Schema } from "../core/schema.js";
import { Shared } from "../core/shared.js";
import { SharedPersonal } from "../core/shared-personal.js";
import * as Split from "../core/split.js";
import {
  checkPayers,
  checkSplit,
  conversionRecord,
  convertedBalances,
  itemTotal,
  SPLIT_MODES,
  transfersIn,
} from "../core/split.js";
import { Store } from "../core/store.js";
import { Cloud } from "../sync/cloud.js";
import { SharedCloud } from "../sync/shared-cloud.js";
import { Sync } from "../sync/sync.js";
import { Forms } from "./index.js";
import { Dates } from "../lib/dates.js";
import { attrs, html } from "../lib/html.js";
import { $, $$, numberText, toNumber, uid } from "../lib/utils.js";
import { categoryOptions, currencyOptions, Field } from "../ui/fields.js";
import { Modal } from "../ui/modal.js";
import { Toast } from "../ui/toast.js";

/** "3/12/2026" a partir de "2026-12-03". */
const dmy = date => date.split("-").reverse().join("/");
/** El próximo id libre de miembro ("m5"). */
const nextMemberId = members => `m${Math.max(0, ...members.map(m => Number(m.id.replace(/\D/g, "")) || 0)) + 1}`;

export const SharedForms = {
  /** Cuenta compartida (crear o editar personas, moneda y tipo de dólar). */
  shared(id) {
    const st = Store.state;
    const existing = id ? Shared.find(id) : null;
    if (id && !existing) return;
    if (existing && !Shared.isOwner(existing)) {
      Toast.show("Solo el dueño cambia los datos del grupo.");
      return;
    }
    // A quién no se puede sacar: tiene gastos o pagos
    const used = new Set(
      existing
        ? [
            ...existing.items.flatMap(it => [...it.payers.map(p => p.m), ...it.split.among]),
            ...existing.payments.flatMap(p => (p.kind === "convert" ? p.moves.map(mv => mv.m) : [p.from, p.to])),
          ]
        : [],
    );
    Modal.open({
      title: existing ? "Editar cuenta compartida" : "Nueva cuenta compartida",
      description: existing
        ? "Podés cambiar nombres y sumar personas. Solo se puede sacar a alguien si no tiene gastos ni pagos."
        : "Después cargás quién pagó qué.",
      body: html`<div class="form-grid">
        ${Field.input({ label: "Nombre", name: "name", value: existing?.name ?? "", required: true, maxlength: 60, placeholder: "Asado del sábado, viaje a Mendoza…", autocomplete: "off", full: true })}
        ${Field.input({ label: "Fecha", name: "date", type: "date", value: existing?.date ?? Dates.today(), required: true })}
        ${Field.select({ label: "Moneda del grupo", name: "currency", value: existing?.currency ?? st.settings.baseCurrency, options: currencyOptions() })}
        ${Field.select({ label: "Dólar para convertir pesos", name: "dolar", value: existing?.dolar ?? "bolsa", options: Object.entries(FX.DOLAR_TYPES), full: true, hint: "Se usa para los gastos en otra moneda que cargues desde ahora. Los que ya están no cambian." })}
        ${
          existing
            ? existing.members.map((m, i) =>
                Field.input({
                  label: i === 0 ? "Tu nombre" : `Persona ${i + 1}`,
                  name: `member-${m.id}`,
                  value: m.name,
                  maxlength: 30,
                  required: i === 0 || used.has(m.id),
                  autocomplete: "off",
                  hint: i > 0 && !used.has(m.id) ? "Dejalo vacío para sacarlo." : "",
                }),
              )
            : Field.input({
                label: "Tu nombre",
                name: "member-new",
                value: "Yo",
                maxlength: 30,
                required: true,
                autocomplete: "off",
              })
        }
        ${Field.checkbox({ label: "Sumar mi parte a mis gastos (entra sola en estadísticas y presupuestos)", name: "personal", checked: existing ? existing.personal === "auto" : true, disabled: Boolean(existing?.expenseId && existing.personal !== "auto") })}
        ${existing?.expenseId && existing.personal !== "auto" && html`<p class="hint-line field--full">Anotaste tu parte a mano. Para que entre sola, usá «Pasar a automático» en el grupo.</p>`}
        ${Field.select({ label: "Categoría de mi parte", name: "categoryId", value: existing?.categoryId ?? (st.categories.some(c => c.id === "comida") ? "comida" : Finance.defaultCategoryId()), options: categoryOptions(), full: true })}
        ${Field.input({ label: existing ? "Sumar personas" : "Con quién", name: "more", maxlength: 400, placeholder: "Pitote, Garu, Baren", autocomplete: "off", full: true, required: !existing, hint: "Separá los nombres con comas." })}
      </div>`,
      focus: existing ? null : 'input[name="name"]',
      deleteLabel: "Eliminar cuenta",
      onDelete:
        existing &&
        (() => {
          Store.commitWithUndo(`Eliminaste “${existing.name}”.`, state => {
            state.shared = state.shared.filter(x => x.id !== id);
            SharedPersonal.sync(state); // se van también tus gastos vinculados
          });
          Router.go("compartidos");
        }),
      onSubmit: (data, form) => {
        const more = data.more
          .split(/[,;\n]/)
          .map(x => x.trim().slice(0, 30))
          .filter(Boolean);
        const kept = existing
          ? existing.members
              .map(m => ({ id: m.id, name: (data[`member-${m.id}`] ?? "").trim().slice(0, 30) }))
              .filter(m => m.name)
          : [{ id: "m1", name: (data["member-new"] || "Yo").trim() }];
        const members = [...kept];
        for (const name of more) members.push({ id: nextMemberId(members), name });
        const input = $('input[name="more"]', form);
        if (members.length < 2 || members.length > 20) {
          input.setCustomValidity(
            members.length < 2 ? "Agregá al menos una persona más." : "Hasta 20 personas por cuenta.",
          );
          input.reportValidity();
          return false;
        }
        const newId = existing?.id ?? uid();
        Store.commit(state => {
          const values = {
            name: data.name.trim(),
            date: data.date,
            currency: data.currency,
            dolar: data.dolar,
            members,
            categoryId: data.categoryId,
            // Si ya anotaste tu parte a mano, se queda apagado hasta "Pasar a automático"
            personal:
              existing?.expenseId && existing.personal !== "auto" ? "off" : data.personal === "on" ? "auto" : "off",
          };
          if (existing) {
            const target = state.shared.find(x => x.id === id);
            Object.assign(target, values);
            // Los gastos en la moneda nueva del grupo pasan a cotización 1
            for (const it of target.items) if (it.currency === target.currency) it.rate = 1;
            delete target.demo;
          } else {
            state.shared.push(Schema.sharedEvent({ id: newId, ...values, items: [], payments: [] }));
          }
          SharedPersonal.sync(state);
        });
        UIState.sharedId = newId;
        if (Router.current() !== "compartido") Router.go("compartido");
        if (!existing) setTimeout(() => Forms.sharedItem(newId), 50);
      },
    });
  },

  /**
   * Un gasto dentro de una cuenta compartida: moneda y cotización, quién pagó (uno o varios),
   * cómo se divide (iguales, montos, porcentajes o partes) y propina e impuestos en %.
   */
  sharedItem(eventId, itemId) {
    const ev = Shared.find(eventId);
    if (!ev) return;
    const existing = itemId ? ev.items.find(it => it.id === itemId) : null;
    if (itemId && !existing) return;
    if (existing && !Shared.canEdit(ev, existing)) {
      Toast.show("Lo cargó otra persona: solo lo puede cambiar ella o el dueño del grupo.");
      return;
    }
    const me = Shared.me(ev);
    const it = existing ?? {
      description: "",
      amount: "",
      currency: ev.currency,
      date: Dates.today(),
      payers: [{ m: me, amount: 0 }],
      split: { mode: "equal", among: ev.members.map(m => m.id) },
    };
    const today = Dates.today();
    const mode = it.split.mode ?? "equal";
    const several = it.payers.length > 1;
    const value = m => it.split.values?.[m] ?? (mode === "shares" ? 1 : "");
    const included = m => (mode === "equal" ? it.split.among.includes(m) : m in (it.split.values ?? {}));
    const paidBy = m => it.payers.find(p => p.m === m)?.amount ?? "";
    Modal.open({
      title: existing ? "Editar gasto" : `Agregar a “${ev.name}”`,
      body: html`<div class="form-grid">
        ${Field.input({ label: "Qué se pagó", name: "description", value: it.description, required: true, maxlength: 60, placeholder: "Carne, bebidas, nafta…", autocomplete: "off", full: true })}
        ${Field.number({ label: "Monto (consumo)", name: "amount", value: it.amount, required: true, min: "0.01" })}
        ${Field.select({ label: "Moneda", name: "currency", value: it.currency, options: currencyOptions() })}
        <div class="field--full form-grid shared-rate" data-rate hidden>
          ${Field.number({ label: "Cotización", name: "rate", value: existing?.rate && existing.currency !== ev.currency ? existing.rate : "", min: "0.000001", hint: " " })}
          <p class="hint-line" data-rate-status aria-live="polite"></p>
        </div>
        ${Field.input({ label: "Fecha", name: "date", type: "date", value: it.date, required: true, max: today })}
        <details class="field--full more"${attrs({ open: Boolean(it.tip || it.tax) })}>
          <summary>Propina e impuestos</summary>
          <div class="form-grid">
            ${Field.number({ label: "Propina (%)", name: "tip", value: it.tip ?? "", min: "0", placeholder: "0" })}
            ${Field.number({ label: "Impuestos / tax (%)", name: "tax", value: it.tax ?? "", min: "0", placeholder: "0" })}
            <p class="hint-line field--full">Se suman al consumo y se reparten en proporción a lo que le toca a cada uno.</p>
          </div>
        </details>

        <fieldset class="field field--full split-box"><legend>Quién pagó</legend>
          <div data-payer-one${attrs({ hidden: several })}>
            ${Field.select({ label: "Lo pagó", name: "paidBy", value: it.payers[0].m, options: ev.members.map(m => [m.id, m.id === me ? `${m.name} (vos)` : m.name]), full: true })}
          </div>
          <div class="split-rows" data-payer-many${attrs({ hidden: !several })}>${ev.members.map(
            m =>
              html`<label class="split-row"><span>${m.name}</span><input class="input" name="paid-${m.id}" inputmode="decimal" autocomplete="off" placeholder="0" value="${several ? numberText(paidBy(m.id)) : ""}" aria-label="Lo que puso ${m.name}"></label>`,
          )}</div>
          <button type="button" class="btn btn--compact btn--ghost" data-toggle-payers>${several ? "Pagó una sola persona" : "Pagaron varios"}</button>
          <p class="hint-line" data-payer-status aria-live="polite"></p>
        </fieldset>

        <fieldset class="field field--full split-box"><legend>Cómo se divide</legend>
          <div class="choice" role="radiogroup" aria-label="Cómo se divide">${Object.entries(SPLIT_MODES).map(
            ([k, label]) =>
              html`<label class="choice__opt"><input type="radio" name="mode" value="${k}"${attrs({ checked: k === mode })}><span>${label}</span></label>`,
          )}</div>
          <div class="split-rows">${ev.members.map(
            m => html`<div class="split-row" data-member="${m.id}">
              <label class="check"><input type="checkbox" name="in-${m.id}"${attrs({ checked: included(m.id) })}><span>${m.name}</span></label>
              <input class="input" name="value-${m.id}" inputmode="decimal" autocomplete="off" value="${mode === "equal" ? "" : numberText(value(m.id))}" aria-label="Lo de ${m.name}" data-split-value>
              <span class="small muted split-row__share" data-share="${m.id}"></span>
            </div>`,
          )}</div>
          <p class="hint-line" data-split-status aria-live="polite"></p>
        </fieldset>
        <p class="form-error field--full" role="alert" data-item-error></p>
      </div>`,
      focus: existing ? null : 'input[name="description"]',
      onReady: form => {
        this.wireRate(form, ev, existing);
        this.wireSplit(form, ev);
      },
      onDelete:
        existing &&
        (() =>
          Store.commitWithUndo(`Sacaste “${existing.description}”.`, state => {
            const target = state.shared.find(x => x.id === eventId);
            target.items = target.items.filter(x => x.id !== itemId);
            SharedPersonal.sync(state);
          })),
      onSubmit: (data, form) => {
        const draft = this.readItem(form, ev);
        const error = this.itemError(draft);
        if (error) {
          $("[data-item-error]", form).textContent = error;
          return false;
        }
        const other = data.currency !== ev.currency;
        const rateInfo = form._rate ?? {};
        const values = {
          description: data.description.trim(),
          date: [data.date, today].sort()[0], // nunca después de hoy
          amount: draft.amount,
          currency: data.currency,
          rate: other ? toNumber(data.rate) : 1,
          rateSource: other ? (rateInfo.manual ? "Manual" : rateInfo.source || "Manual") : "",
          rateDate: other ? (rateInfo.manual ? data.date : rateInfo.date || data.date) : "",
          payers: draft.payers,
          split: draft.split,
          tip: draft.tip,
          tax: draft.tax,
        };
        if (!values.tip) delete values.tip;
        if (!values.tax) delete values.tax;
        Store.commit(state => {
          const target = state.shared.find(x => x.id === eventId);
          if (existing) {
            const item = target.items.find(x => x.id === itemId);
            delete item.tip;
            delete item.tax;
            Object.assign(item, values);
          } else target.items.push({ id: uid(), ...values, ...Shared.stamp(ev) });
          delete target.demo;
          SharedPersonal.sync(state);
        });
        Toast.show(existing ? "Gasto actualizado." : `Agregaste ${values.description}.`);
      },
    });
  },

  /** Lo que dice el formulario del gasto, como gasto (sin moneda ni cotización). */
  readItem(form, ev) {
    const val = name => toNumber($(`input[name="${name}"]`, form)?.value);
    const amount = Math.round(val("amount") * 100) / 100;
    const tip = Math.max(0, val("tip"));
    const tax = Math.max(0, val("tax"));
    const mode = $('input[name="mode"]:checked', form).value;
    const ids = ev.members.map(m => m.id).filter(m => $(`input[name="in-${m}"]`, form).checked);
    const split =
      mode === "equal"
        ? { mode, among: ids }
        : {
            mode,
            among: ids,
            values: Object.fromEntries(ids.map(m => [m, val(`value-${m}`)]).filter(([, v]) => v > 0)),
          };
    const several = !$("[data-payer-many]", form).hidden;
    const item = { amount, tip, tax, split, payers: [] };
    const total = itemTotal(item);
    item.payers = several
      ? ev.members
          .map(m => ({ m: m.id, amount: Math.round(val(`paid-${m.id}`) * 100) / 100 }))
          .filter(p => p.amount > 0)
      : [{ m: $('select[name="paidBy"]', form).value, amount: total }];
    return item;
  },

  /** Por qué no se puede guardar el gasto, o "" si está bien. */
  itemError(item) {
    if (!(item.amount > 0)) return "Escribí el monto.";
    const split = checkSplit(item);
    if (!split.ok) {
      if (split.unit === "people") return "Elegí al menos una persona para dividir.";
      const what = split.unit === "pct" ? `${numberText(Math.abs(split.diff))}%` : numberText(Math.abs(split.diff));
      return split.diff > 0 ? `La división no cierra: faltan ${what}.` : `La división no cierra: sobran ${what}.`;
    }
    if (!item.payers.length) return "Escribí cuánto puso cada uno.";
    const paid = checkPayers(item);
    if (!paid.ok)
      return paid.diff > 0
        ? `Lo que pusieron no llega al total: faltan ${numberText(paid.diff)}.`
        : `Lo que pusieron pasa el total: sobran ${numberText(-paid.diff)}.`;
    return "";
  },

  /** Muestra en vivo cuánto le toca a cada uno, si la división cierra y si lo pagado suma el total. */
  wireSplit(form, ev) {
    const many = $("[data-payer-many]", form);
    const one = $("[data-payer-one]", form);
    const toggle = $("[data-toggle-payers]", form);
    const currency = () => $('select[name="currency"]', form).value;
    const update = () => {
      const item = this.readItem(form, ev);
      const mode = item.split.mode;
      for (const row of $$("[data-member]", form)) {
        const m = row.dataset.member;
        const on = $(`input[name="in-${m}"]`, form).checked;
        const input = $("[data-split-value]", row);
        input.hidden = mode === "equal";
        input.disabled = !on;
        input.placeholder = mode === "percent" ? "%" : mode === "shares" ? "1" : "0";
        if (mode === "shares" && on && !input.value) input.value = "1";
      }
      const shares = item.amount > 0 && checkSplit(item).ok ? Split.shares(item) : {};
      for (const m of ev.members) {
        $(`[data-share="${m.id}"]`, form).textContent = shares[m.id] ? Money.format(shares[m.id], currency()) : "";
      }
      const split = checkSplit(item);
      const total = itemTotal(item);
      $("[data-split-status]", form).textContent = !item.amount
        ? ""
        : split.ok
          ? `Total con propina e impuestos: ${Money.format(total, currency())}.`
          : split.unit === "people"
            ? "Elegí al menos una persona."
            : `${split.diff > 0 ? "Faltan" : "Sobran"} ${split.unit === "pct" ? `${numberText(Math.abs(split.diff))}%` : Money.format(Math.abs(split.diff), currency())}.`;
      const paid = checkPayers(item);
      $("[data-payer-status]", form).textContent =
        many.hidden || !item.amount
          ? ""
          : paid.ok
            ? "Lo que pusieron suma el total."
            : `${paid.diff > 0 ? "Faltan" : "Sobran"} ${Money.format(Math.abs(paid.diff), currency())} para llegar a ${Money.format(total, currency())}.`;
      $("[data-item-error]", form).textContent = "";
    };
    toggle.addEventListener("click", () => {
      const toMany = many.hidden;
      many.hidden = !toMany;
      one.hidden = toMany;
      toggle.textContent = toMany ? "Pagó una sola persona" : "Pagaron varios";
      update();
    });
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    update();
  },

  /**
   * Cotización del gasto: aparece si la moneda no es la del grupo, se busca sola para la fecha
   * (ArgentinaDatos o Frankfurter) y se puede escribir a mano, que pisa la automática.
   * Lo elegido queda en form._rate = { source, date, manual }.
   */
  wireRate(form, ev, existing) {
    const block = $("[data-rate]", form);
    const status = $("[data-rate-status]", form);
    const rate = $('input[name="rate"]', form);
    const currency = $('select[name="currency"]', form);
    const date = $('input[name="date"]', form);
    const amount = $('input[name="amount"]', form);
    const label = $("[data-rate] .field > span", form);
    const hint = $("[data-rate] .field__hint", form);
    const keepStored = existing && existing.currency !== ev.currency;
    form._rate = keepStored
      ? { source: existing.rateSource, date: existing.rateDate, manual: existing.rateSource === "Manual" }
      : { manual: false };
    let asked = 0;
    let first = true;
    const showConverted = () => {
      const r = toNumber(rate.value);
      const a = toNumber(amount.value);
      hint.textContent =
        r > 0 && a > 0 ? `${Money.format(a, currency.value)} ≈ ${Money.format(a * r, ev.currency)}` : " ";
    };
    const lookup = async () => {
      const other = currency.value !== ev.currency;
      block.hidden = !other;
      rate.required = other;
      label.textContent = `1 ${currency.value} en ${ev.currency}`;
      showConverted();
      if (!other) return;
      // Al abrir un gasto ya cargado se muestra lo guardado; solo se busca de nuevo si cambia la moneda o la fecha
      if (first && keepStored) {
        first = false;
        status.textContent = form._rate.manual
          ? "La escribiste vos."
          : `${form._rate.source} del ${dmy(form._rate.date || existing.date)}. Guardada con el gasto.`;
        return;
      }
      first = false;
      if (form._rate.manual && rate.value) return;
      const ticket = ++asked;
      status.textContent = "Buscando la cotización…";
      const quote = await FX.quote(currency.value, ev.currency, date.value || Dates.today(), { dolar: ev.dolar });
      if (ticket !== asked) return; // ya cambió la moneda o la fecha
      if (!quote) {
        form._rate = { manual: true };
        status.textContent = FX.supported(currency.value, ev.currency)
          ? "No pudimos traer la cotización y no hay una guardada. Escribila a mano."
          : `No hay cotización automática entre ${currency.value} y ${ev.currency}. Escribila a mano.`;
        return;
      }
      rate.value = numberText(quote.rate);
      form._rate = { source: quote.source, date: quote.date, manual: false };
      status.textContent = quote.cached
        ? `Sin conexión: usamos la última guardada (${quote.source}, ${dmy(quote.date)}). Podés corregirla.`
        : `${quote.source} del ${dmy(quote.date)}. Podés cambiarla a mano.`;
      showConverted();
    };
    rate.addEventListener("input", () => {
      form._rate = { manual: true };
      status.textContent = "La escribiste vos: se usa esta.";
      showConverted();
    });
    amount.addEventListener("input", showConverted);
    currency.addEventListener("change", () => {
      form._rate = { manual: false };
      rate.value = "";
      lookup();
    });
    date.addEventListener("change", () => {
      if (!form._rate.manual) lookup();
    });
    lookup();
  },

  /** Datos para pagarle a un miembro: alias de Mercado Pago, usuario de Venmo o Zelle. Solo para copiar. */
  sharedMember(eventId, memberId) {
    const ev = Shared.find(eventId);
    const member = ev?.members.find(m => m.id === memberId);
    if (!member) return;
    // En un grupo compartido, cada invitado carga solo sus propios datos (el dueño, los de cualquiera)
    const viaBase = ev.cloud && !Shared.isOwner(ev);
    if (viaBase && memberId !== Shared.me(ev)) {
      Toast.show("Cada persona carga sus propios datos para que le paguen.");
      return;
    }
    const pay = member.pay ?? {};
    Modal.open({
      title: `Datos para pagarle a ${member.name}`,
      description: "Se muestran al saldar, con un botón para copiar. Numo no hace pagos.",
      body: html`<div class="form-grid">
        ${Field.input({ label: "Alias o CVU de Mercado Pago", name: "mp", value: pay.mp ?? "", maxlength: 60, autocomplete: "off", placeholder: "nombre.apellido.mp", full: true })}
        ${Field.input({ label: "Usuario de Venmo", name: "venmo", value: pay.venmo ?? "", maxlength: 60, autocomplete: "off", placeholder: "@usuario", full: true })}
        ${Field.input({ label: "Zelle (mail o teléfono)", name: "zelle", value: pay.zelle ?? "", maxlength: 60, autocomplete: "off", full: true })}
      </div>`,
      onSubmit: (data, form) => {
        const next = {};
        for (const k of ["mp", "venmo", "zelle"]) if (data[k].trim()) next[k] = data[k].trim().slice(0, 60);
        const apply = () =>
          Store.commit(state => {
            const g = state.shared.find(x => x.id === eventId);
            const m = g.members.find(x => x.id === memberId);
            if (Object.keys(next).length) m.pay = next;
            else delete m.pay;
            if (viaBase) SharedCloud.markMeta(g); // ya quedó guardado en la base
          });
        if (!viaBase) {
          apply();
          Toast.show(`Guardaste los datos de ${member.name}.`);
          return;
        }
        // Un invitado no puede cambiar los datos del grupo: lo suyo va por una función de la base
        const button = $('button[type="submit"]', form.closest("dialog"));
        button.disabled = true;
        SharedCloud.setMyPay(eventId, next)
          .then(() => {
            Modal.close("submit");
            apply();
            Toast.show("Guardaste tus datos para que te paguen.");
          })
          .catch(error => {
            button.disabled = false;
            Toast.show(SharedCloud.joinMessage(error));
          });
        return false;
      },
    });
  },

  /** Registrar un pago, completo o parcial. Viene armado desde "quién le paga a quién". */
  sharedPayment(eventId, prefill = {}) {
    const ev = Shared.find(eventId);
    if (!ev) return;
    const me = Shared.me(ev);
    const people = ev.members.map(m => [m.id, m.id === me ? `${m.name} (vos)` : m.name]);
    const currencies = [...new Set([ev.currency, ...Shared.currencies(ev)])].map(c => [c, c]);
    const from = prefill.from ?? me;
    const to = prefill.to ?? ev.members.find(m => m.id !== from).id;
    Modal.open({
      title: "Registrar un pago",
      description: "Anotá lo que alguien le pasó a otro, completo o una parte. Numo no hace pagos.",
      submitLabel: "Registrar",
      body: html`<div class="form-grid">
        ${Field.select({ label: "Pagó", name: "from", value: from, options: people })}
        ${Field.select({ label: "Le pagó a", name: "to", value: to, options: people })}
        ${Field.number({ label: "Monto", name: "amount", value: prefill.amount ?? "", required: true, min: "0.01" })}
        ${Field.select({ label: "Moneda", name: "currency", value: prefill.currency ?? ev.currency, options: currencies })}
        ${Field.input({ label: "Fecha", name: "date", type: "date", value: Dates.today(), required: true, max: Dates.today() })}
        ${Field.input({ label: "Nota", name: "note", maxlength: 80, autocomplete: "off", placeholder: "Transferencia, efectivo…" })}
        <div class="field--full" data-pay-details aria-live="polite"></div>
        <p class="form-error field--full" role="alert" data-pay-error></p>
      </div>`,
      onReady: form => {
        const toSelect = $('select[name="to"]', form);
        const show = () => {
          const m = ev.members.find(x => x.id === toSelect.value);
          const details = Shared.payDetailsHTML(m);
          $("[data-pay-details]", form).innerHTML = String(
            details ? html`<span class="small muted">Datos de ${m.name}</span>${details}` : "",
          );
        };
        toSelect.addEventListener("change", show);
        show();
      },
      onSubmit: (data, form) => {
        if (data.from === data.to) {
          $("[data-pay-error]", form).textContent = "Elegí dos personas distintas.";
          return false;
        }
        const payment = {
          id: uid(),
          date: data.date,
          from: data.from,
          to: data.to,
          amount: Math.round(toNumber(data.amount) * 100) / 100,
          currency: data.currency,
          note: data.note.trim().slice(0, 80),
        };
        Store.commitWithUndo(
          `Registraste que ${Shared.name(ev, payment.from)} le pagó ${Money.format(payment.amount, payment.currency)} a ${Shared.name(ev, payment.to)}.`,
          state => {
            state.shared.find(x => x.id === eventId).payments.push({ ...payment, ...Shared.stamp(ev) });
          },
        );
      },
    });
  },

  /**
   * "Compartir": pasa el grupo a tu cuenta de Numo para que otras personas puedan sumarse.
   * Necesita cuenta en la web (no anda dentro de Claude). Vos quedás como dueño.
   */
  async shareGroup(eventId) {
    const ev = Shared.find(eventId);
    if (!ev || ev.cloud) return;
    if (ev.demo) return Toast.show("Es un grupo de ejemplo: creá uno tuyo para compartirlo.");
    if (typeof window.claude?.use === "function")
      return Toast.show("Compartir grupos se puede desde la web de Numo, no dentro de Claude.");
    if (Sync.provider !== "numo") {
      const go = await Modal.confirm({
        title: "Para compartir, entrá a tu cuenta",
        message:
          "Los grupos compartidos se guardan en tu cuenta de Numo, así las otras personas los ven. Creá una cuenta gratis o entrá a la tuya.",
        confirmLabel: "Crear cuenta o entrar",
      });
      if (go) Forms.auth("signup");
      return;
    }
    const ok = await Modal.confirm({
      title: `Compartir “${ev.name}”`,
      message:
        "El grupo pasa a tu cuenta para que otras personas puedan sumarse con un link. Vos quedás como dueño: cambiás los datos del grupo y podés borrar cualquier cosa. Cada invitado edita solo lo que cargó.",
      confirmLabel: "Compartir",
    });
    if (!ok) return;
    const me = Shared.me(ev);
    // En la base el grupo necesita un id con formato UUID; los grupos viejos pueden tener otro
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ev.id);
    const id = isUuid ? ev.id : crypto.randomUUID();
    const owner = Cloud.userId;
    const draft = {
      ...ev,
      id,
      items: ev.items.map(it => ({ ...it, by: owner })),
      payments: ev.payments.map(p => ({ ...p, by: owner })),
    };
    try {
      await SharedCloud.share(draft, me);
    } catch (error) {
      console.error(error);
      Toast.show(
        error?.code === "unavailable"
          ? "Sin conexión: probá de nuevo en un rato."
          : "No se pudo compartir. Probá de nuevo en un rato.",
      );
      return;
    }
    Store.commit(state => {
      const target = state.shared.find(x => x.id === eventId);
      Object.assign(target, {
        id,
        items: draft.items,
        payments: draft.payments,
        cloud: {
          role: "owner",
          me,
          accounts: [{ member: me, role: "owner", user: owner, joined: new Date().toISOString() }],
        },
      });
      SharedPersonal.sync(state); // si cambió el id, los gastos vinculados se renuevan
    });
    UIState.sharedId = id;
    App.render();
    Toast.show("Listo: el grupo está en tu cuenta. Ahora mandá el link para invitar.");
    Forms.sharedInvite(id);
  },

  /** "Marcar saldado": registra los pagos que faltan, moneda por moneda. */
  settleShared(eventId) {
    const ev = Shared.find(eventId);
    if (!ev) return;
    const pending = Shared.transfers(ev);
    if (!pending.length) return;
    Store.commitWithUndo("Registraste los pagos: quedaron a mano.", state => {
      const target = state.shared.find(x => x.id === eventId);
      for (const t of pending)
        target.payments.push({
          id: uid(),
          date: Dates.today(),
          from: t.from,
          to: t.to,
          amount: t.amount,
          currency: t.currency,
          note: "Saldado",
          ...Shared.stamp(ev),
        });
    });
  },

  /** Saca un pago o un pase de moneda del historial. */
  removeSharedPayment(eventId, paymentId) {
    const ev = Shared.find(eventId);
    if (
      ev &&
      !Shared.canEdit(
        ev,
        ev.payments.find(p => p.id === paymentId),
      )
    ) {
      Toast.show("Lo registró otra persona: solo lo puede sacar ella o el dueño del grupo.");
      return;
    }
    Store.commitWithUndo("Sacaste el pago.", state => {
      const target = state.shared.find(x => x.id === eventId);
      target.payments = target.payments.filter(p => p.id !== paymentId);
    });
  },

  /**
   * "Pasar todo a una moneda": muestra los saldos convertidos con las cotizaciones que elijas.
   * Sirve para mirar o para saldar en esa moneda; los gastos guardados no cambian.
   */
  sharedConvert(eventId) {
    const ev = Shared.find(eventId);
    if (!ev) return;
    const rows = Shared.balances(ev);
    const used = Shared.currencies(ev).filter(c => rows.some(r => Math.abs(r.by[c]?.balance ?? 0) > 0.004));
    const name = id => Shared.name(ev, id);
    const others = target => used.filter(c => c !== target);
    Modal.open({
      title: "Pasar todo a una moneda",
      description: "Para ver o saldar todo en una sola moneda. Los gastos guardados no cambian.",
      submitLabel: "Saldar así",
      body: html`<div class="form-grid">
        ${Field.select({ label: "Moneda", name: "target", value: ev.currency, options: used.length ? [...new Set([ev.currency, ...used])].map(c => [c, c]) : [[ev.currency, ev.currency]], full: true })}
        <div class="field--full form-grid" data-convert-rates></div>
        <div class="field--full" data-convert-preview aria-live="polite"></div>
      </div>`,
      onReady: form => {
        const target = $('select[name="target"]', form);
        const box = $("[data-convert-rates]", form);
        const preview = $("[data-convert-preview]", form);
        const rates = () =>
          Object.fromEntries($$("input[data-cur]", form).map(i => [i.dataset.cur, toNumber(i.value)]));
        const render = () => {
          const r = rates();
          const missing = others(target.value).some(c => !(r[c] > 0));
          const conv = convertedBalances(ev, target.value, r, rows);
          const plan = missing ? [] : transfersIn(conv, target.value);
          $('button[type="submit"]', form).disabled = missing || !plan.length;
          preview.innerHTML = String(
            missing
              ? html`<p class="hint-line">Completá las cotizaciones.</p>`
              : plan.length
                ? html`<ul class="mini-list">${plan.map(t => html`<li><span>${name(t.from)} → ${name(t.to)}</span><span>${Money.format(t.amount, t.currency)}</span></li>`)}</ul>`
                : html`<p class="hint-line">Pasado a ${target.value}, están todos a mano.</p>`,
          );
        };
        const build = () => {
          box.innerHTML = String(
            html`${others(target.value).map(c =>
              Field.number({
                label: `1 ${c} en ${target.value}`,
                name: `rate-${c}`,
                "data-cur": c,
                min: "0.000001",
                hint: "Buscando…",
              }),
            )}`,
          );
          for (const c of others(target.value)) {
            const input = $(`input[data-cur="${c}"]`, form);
            FX.quote(c, target.value, Dates.today(), { dolar: ev.dolar }).then(q => {
              const hint = input.closest(".field").querySelector(".field__hint");
              if (q && !input.value) input.value = numberText(q.rate);
              hint.textContent = q
                ? `${q.source}${q.cached ? " (guardada)" : ""}, ${dmy(q.date)}`
                : "Escribila a mano.";
              render();
            });
          }
          render();
        };
        target.addEventListener("change", build);
        form.addEventListener("input", render);
        build();
      },
      onSubmit: (data, form) => {
        const r = Object.fromEntries($$("input[data-cur]", form).map(i => [i.dataset.cur, toNumber(i.value)]));
        const conversion = conversionRecord(ev, data.target, r, { id: uid(), date: Dates.today() }, rows);
        const plan = transfersIn(convertedBalances(ev, data.target, r, rows), data.target);
        Store.commitWithUndo(`Saldaron todo en ${data.target}.`, state => {
          const target = state.shared.find(x => x.id === eventId);
          if (conversion.moves.length) target.payments.push({ ...conversion, ...Shared.stamp(ev) });
          for (const t of plan)
            target.payments.push({
              id: uid(),
              date: Dates.today(),
              from: t.from,
              to: t.to,
              amount: t.amount,
              currency: t.currency,
              note: `Saldado en ${data.target}`,
              ...Shared.stamp(ev),
            });
        });
      },
    });
  },

  /**
   * "Pasar a automático": borra el gasto de "mi parte" anotado a mano y lo reemplaza por los
   * vinculados, uno por cada gasto del grupo donde tenés parte. Se puede deshacer.
   */
  async sharedAuto(eventId) {
    const ev = Shared.find(eventId);
    if (!ev) return;
    const manual = ev.expenseId && Store.state.expenses.find(e => e.id === ev.expenseId);
    const count = ev.items.filter(it => (Split.shares(it)[Shared.me(ev)] ?? 0) > 0).length;
    const ok = await Modal.confirm({
      title: "Pasar a automático",
      message: `${manual ? `Se borra el gasto que anotaste a mano (“${manual.description}”, ${Money.format(manual.amount, manual.currency)}) y tu parte` : "Tu parte"} se reemplaza por ${count} ${count === 1 ? "gasto vinculado" : "gastos vinculados"}, uno por cada gasto del grupo donde tenés parte. Si cambia un gasto del grupo, cambia el tuyo. Lo podés deshacer.`,
      confirmLabel: "Pasar a automático",
    });
    if (!ok) return;
    Store.commitWithUndo("Tu parte ahora entra sola en tus gastos.", state => {
      const target = state.shared.find(x => x.id === eventId);
      if (target.expenseId) state.expenses = state.expenses.filter(e => e.id !== target.expenseId);
      delete target.expenseId;
      target.personal = "auto";
      SharedPersonal.sync(state);
    });
  },

  /** Anota en tus gastos lo que te tocó pagar en una cuenta compartida (en la moneda del grupo). */
  sharedMine(eventId) {
    const ev = Shared.find(eventId);
    if (!ev) return;
    const share = Shared.myShareInGroupCurrency(ev);
    const st = Store.state;
    Modal.open({
      title: "Anotar mi parte",
      description: `Te tocó ${Money.format(share, ev.currency)} de “${ev.name}”. Se suma a tus gastos con esta categoría y fecha.`,
      submitLabel: "Anotar",
      body: html`<div class="form-grid">
        ${Field.chips({ label: "Categoría", name: "categoryId", value: st.categories.some(c => c.id === "comida") ? "comida" : Finance.defaultCategoryId(), options: st.categories.map(c => [c.id, c.icon, c.name]) })}
        ${Field.input({ label: "Fecha", name: "date", type: "date", value: ev.date, required: true, full: true })}
      </div>`,
      onSubmit: data => {
        const expenseId = uid();
        Store.commit(state => {
          state.expenses.push(
            Schema.expense(
              {
                id: expenseId,
                description: `${ev.name} (mi parte)`,
                amount: Math.round(share * 100) / 100,
                currency: ev.currency,
                date: data.date,
                categoryId: data.categoryId,
                paymentMethod: "",
              },
              { ids: new Set(state.categories.map(c => c.id)), fallback: Finance.defaultCategoryId() },
            ),
          );
          state.shared.find(x => x.id === eventId).expenseId = expenseId;
        });
        Toast.show(`Anotaste ${Money.format(share, ev.currency)} en tus gastos.`);
      },
    });
  },
};
