import { Router } from "../app/router.js";
import { UIState } from "../app/state.js";
import { Finance } from "../core/finance.js";
import { FX } from "../core/fx.js";
import { Money } from "../core/money.js";
import { Schema } from "../core/schema.js";
import { Shared } from "../core/shared.js";
import { conversionRecord, convertedBalances, transfersIn } from "../core/split.js";
import { Store } from "../core/store.js";
import { Forms } from "./index.js";
import { Dates } from "../lib/dates.js";
import { attrs, html } from "../lib/html.js";
import { $, $$, numberText, toNumber, uid } from "../lib/utils.js";
import { currencyOptions, Field } from "../ui/fields.js";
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
        ${Field.input({ label: existing ? "Sumar personas" : "Con quién", name: "more", maxlength: 400, placeholder: "Pitote, Garu, Baren", autocomplete: "off", full: true, required: !existing, hint: "Separá los nombres con comas." })}
      </div>`,
      focus: existing ? null : 'input[name="name"]',
      deleteLabel: "Eliminar cuenta",
      onDelete:
        existing &&
        (() => {
          Store.commitWithUndo(`Eliminaste “${existing.name}”.`, state => {
            state.shared = state.shared.filter(x => x.id !== id);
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
        });
        UIState.sharedId = newId;
        if (Router.current() !== "compartido") Router.go("compartido");
        if (!existing) setTimeout(() => Forms.sharedItem(newId), 50);
      },
    });
  },

  /** Un gasto dentro de una cuenta compartida, en la moneda que sea, con su cotización. */
  sharedItem(eventId, itemId) {
    const ev = Shared.find(eventId);
    if (!ev) return;
    const existing = itemId ? ev.items.find(it => it.id === itemId) : null;
    if (itemId && !existing) return;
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
    Modal.open({
      title: existing ? "Editar gasto" : `Agregar a “${ev.name}”`,
      body: html`<div class="form-grid">
        ${Field.input({ label: "Qué se pagó", name: "description", value: it.description, required: true, maxlength: 60, placeholder: "Carne, bebidas, nafta…", autocomplete: "off", full: true })}
        ${Field.number({ label: "Monto", name: "amount", value: it.amount, required: true, min: "0.01" })}
        ${Field.select({ label: "Moneda", name: "currency", value: it.currency, options: currencyOptions() })}
        <div class="field--full form-grid shared-rate" data-rate hidden>
          ${Field.number({ label: "Cotización", name: "rate", value: existing?.rate && existing.currency !== ev.currency ? existing.rate : "", min: "0.000001", hint: " " })}
          <p class="hint-line" data-rate-status aria-live="polite"></p>
        </div>
        ${Field.input({ label: "Fecha", name: "date", type: "date", value: it.date, required: true, max: today })}
        ${Field.select({ label: "Lo pagó", name: "paidBy", value: it.payers[0].m, options: ev.members.map(m => [m.id, m.id === me ? `${m.name} (vos)` : m.name]) })}
        <fieldset class="field field--full" style="border:0;padding:0;margin:0"><legend style="margin-bottom:6px">Se divide entre</legend>
          <div class="check-list">${ev.members.map(m => html`<label class="check"><input type="checkbox" name="among-${m.id}"${attrs({ checked: it.split.among.includes(m.id) })}><span>${m.name}</span></label>`)}</div>
        </fieldset>
        <p class="form-error field--full" role="alert" data-item-error></p>
      </div>`,
      focus: existing ? null : 'input[name="description"]',
      onReady: form => this.wireRate(form, ev, existing),
      onDelete:
        existing &&
        (() =>
          Store.commitWithUndo(`Sacaste “${existing.description}”.`, state => {
            const target = state.shared.find(x => x.id === eventId);
            target.items = target.items.filter(x => x.id !== itemId);
          })),
      onSubmit: (data, form) => {
        const among = ev.members.map(m => m.id).filter(m => data[`among-${m}`] === "on");
        if (!among.length) {
          $("[data-item-error]", form).textContent = "Elegí al menos una persona para dividir.";
          return false;
        }
        const amount = toNumber(data.amount);
        const other = data.currency !== ev.currency;
        const rateInfo = form._rate ?? {};
        const values = {
          description: data.description.trim(),
          date: [data.date, today].sort()[0], // nunca después de hoy
          amount,
          currency: data.currency,
          rate: other ? toNumber(data.rate) : 1,
          rateSource: other ? (rateInfo.manual ? "Manual" : rateInfo.source || "Manual") : "",
          rateDate: other ? (rateInfo.manual ? data.date : rateInfo.date || data.date) : "",
          payers: [{ m: data.paidBy, amount }],
          split: { mode: "equal", among },
        };
        Store.commit(state => {
          const target = state.shared.find(x => x.id === eventId);
          if (existing)
            Object.assign(
              target.items.find(x => x.id === itemId),
              values,
            );
          else target.items.push({ id: uid(), ...values });
          delete target.demo;
        });
        Toast.show(existing ? "Gasto actualizado." : `Agregaste ${values.description}.`);
      },
    });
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
        });
    });
  },

  /** Saca un pago o un pase de moneda del historial. */
  removeSharedPayment(eventId, paymentId) {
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
          if (conversion.moves.length) target.payments.push(conversion);
          for (const t of plan)
            target.payments.push({
              id: uid(),
              date: Dates.today(),
              from: t.from,
              to: t.to,
              amount: t.amount,
              currency: t.currency,
              note: `Saldado en ${data.target}`,
            });
        });
      },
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
