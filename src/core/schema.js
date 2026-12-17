import {
  CONFIG,
  CURRENCIES,
  DEFAULT_CARD_TAX,
  DEFAULT_CATEGORIES,
  DEFAULT_RATES,
  DOLAR_SOURCES,
  FREQUENCIES,
  INCOME_SOURCES,
  STATUSES,
  THEMES,
  USAGE,
} from "../config.js";
import { PaymentMethods } from "./payment-methods.js";
import { transfers } from "./split.js";
import { Dates } from "../lib/dates.js";
import { asArray, clamp, deepClone, isHexColor, toNumber, uid } from "../lib/utils.js";

/** Tipos de dólar para convertir pesos en un grupo (ArgentinaDatos). El MEP ("bolsa") es el predeterminado. */
const FX_DOLAR_TYPES = ["bolsa", "blue", "oficial", "tarjeta"];

/* =========================================================================
   4. ESQUEMA DE DATOS: estado inicial, validación y migración desde la v1
   ========================================================================= */
export function createInitialState() {
  return {
    version: CONFIG.schemaVersion,
    meta: { updatedAt: 0 },
    settings: {
      baseCurrency: "ARS",
      monthlyBudget: 900000,
      remindDays: 3,
      autoLogSubscriptions: true,
      theme: "system",
      cardTax: DEFAULT_CARD_TAX,
      ipc: {},
      rates: { ...DEFAULT_RATES },
      dolar: { source: "oficial", oficial: 0, quoteAt: "" },
      paymentMethods: [],
    },
    categories: deepClone(DEFAULT_CATEGORIES),
    subscriptions: [],
    incomes: [],
    expenses: [],
    goals: [],
    categoryBudgets: {},
    installments: [],
    shared: [],
  };
}
/** Lleva una fecha pasada al primer cobro igual o posterior a hoy, sin registrar nada. */
export function nextOnOrAfter(date, frequency, anchorDay, reference = Dates.today()) {
  let current = date;
  for (let guard = 0; current < reference && guard < 1000; guard++)
    current = Dates.addPeriod(current, frequency, anchorDay);
  return current;
}
export const Schema = {
  /** Recibe cualquier cosa (localStorage, nube, archivo importado) y devuelve un estado válido. */
  normalize(raw) {
    const base = createInitialState();
    if (!raw || typeof raw !== "object") return base;
    const src = raw.version >= 2 ? raw : this.fromV1(raw);

    const settings = { ...base.settings, ...(src.settings ?? {}) };
    settings.rates = { ...DEFAULT_RATES, ...(src.settings?.rates ?? {}) };
    for (const c of CURRENCIES)
      settings.rates[c] = toNumber(settings.rates[c]) > 0 ? toNumber(settings.rates[c]) : DEFAULT_RATES[c];
    settings.rates.USD = 1;
    if (!CURRENCIES.includes(settings.baseCurrency)) settings.baseCurrency = "ARS";
    settings.monthlyBudget = Math.max(0, toNumber(settings.monthlyBudget));
    settings.remindDays = [1, 3, 7].includes(Number(settings.remindDays)) ? Number(settings.remindDays) : 3;
    settings.autoLogSubscriptions = settings.autoLogSubscriptions !== false;
    settings.theme = THEMES.some(([v]) => v === settings.theme) ? settings.theme : "system";
    settings.cardTax =
      src.settings?.cardTax === undefined ? DEFAULT_CARD_TAX : clamp(toNumber(settings.cardTax), 0, 200);
    const ipc = {};
    for (const [key, value] of Object.entries(src.settings?.ipc ?? {})) {
      if (/^\d{4}-\d{2}$/.test(key) && value !== "" && value !== null && Number.isFinite(Number(value)))
        ipc[key] = clamp(Number(value), -50, 100);
    }
    settings.ipc = ipc;
    // Métodos de pago propios; en datos de antes, los que ya aparecen en gastos, suscripciones y cuotas
    settings.paymentMethods = Array.isArray(src.settings?.paymentMethods)
      ? PaymentMethods.normalize(src.settings.paymentMethods)
      : PaymentMethods.fromData(src);
    // Lo que trajo la app sola del INDEC (ver core/inflation.js)
    const official = {};
    for (const [key, value] of Object.entries(src.settings?.ipcOfficial ?? {})) {
      if (/^\d{4}-\d{2}$/.test(key) && Number.isFinite(Number(value)) && value !== null && value !== "")
        official[key] = clamp(Number(value), -50, 100);
    }
    settings.ipcOfficial = official;
    const dolar = src.settings?.dolar ?? {};
    settings.dolar = {
      source: DOLAR_SOURCES.some(([v]) => v === dolar.source) ? dolar.source : "oficial",
      oficial: Math.max(0, toNumber(dolar.oficial)),
      quoteAt: typeof dolar.quoteAt === "string" && !Number.isNaN(Date.parse(dolar.quoteAt)) ? dolar.quoteAt : "",
    };

    const rawCategories = asArray(src.categories).length ? src.categories : base.categories;
    const categories = rawCategories.map(c => this.category(c));
    const ctx = { ids: new Set(categories.map(c => c.id)) };
    ctx.fallback = ctx.ids.has("otros") ? "otros" : categories[0].id;

    const categoryBudgets = {};
    for (const [id, value] of Object.entries(src.categoryBudgets ?? {})) {
      if (ctx.ids.has(id) && toNumber(value) > 0) categoryBudgets[id] = toNumber(value);
    }

    return {
      version: CONFIG.schemaVersion,
      meta: { updatedAt: Number(src.meta?.updatedAt) || 0 },
      settings,
      categories,
      subscriptions: asArray(src.subscriptions)
        .map(s => this.subscription(s, ctx))
        .filter(Boolean),
      expenses: asArray(src.expenses)
        .map(e => this.expense(e, ctx))
        .filter(Boolean),
      goals: asArray(src.goals)
        .map(g => this.goal(g, settings.baseCurrency))
        .filter(Boolean),
      incomes: asArray(src.incomes)
        .map(i => this.income(i))
        .filter(Boolean),
      categoryBudgets,
      installments: asArray(src.installments)
        .map(p => this.installment(p, ctx))
        .filter(Boolean),
      shared: asArray(src.shared)
        .map(x => this.sharedEvent(x))
        .filter(Boolean),
    };
  },

  /** Compra en cuotas: genera un gasto por mes. "done" cuenta las cuotas ya registradas. */
  installment(p, ctx) {
    if (!p || !String(p.description ?? "").trim() || !Dates.isValid(p.firstDate)) return null;
    const amount = Math.max(0, toNumber(p.amount));
    if (!amount) return null;
    const count = clamp(Math.round(Number(p.count) || 0), 2, 120);
    return {
      id: String(p.id || uid()),
      description: String(p.description).trim().slice(0, 80),
      amount,
      count,
      currency: CURRENCIES.includes(p.currency) ? p.currency : "ARS",
      firstDate: p.firstDate,
      categoryId: ctx.ids.has(p.categoryId) ? p.categoryId : ctx.fallback,
      paymentMethod: String(p.paymentMethod ?? "").slice(0, 40),
      done: clamp(Math.round(Number(p.done) || 0), 0, count),
      ...(p.cardTax ? { cardTax: true } : {}),
      ...(p.demo ? { demo: true } : {}),
    };
  },

  /** Gasto compartido: la persona 0 sos vos. Cada gasto dice quién pagó y entre quiénes se divide. */
  /**
   * Un grupo de gastos compartidos. Acepta el formato nuevo (miembros con id, monedas por gasto,
   * pagos) y el viejo (personas por posición, una moneda, marca de "saldado"), que convierte sin
   * cambiar ningún saldo: ver migrateSharedEvent.
   */
  sharedEvent(x) {
    if (!x || !String(x.name ?? "").trim()) return null;
    const src = Array.isArray(x.members) ? x : migrateSharedEvent(x);
    if (!src) return null;
    const date = Dates.isValid(src.date) ? src.date : Dates.today();
    const currency = CURRENCIES.includes(src.currency) ? src.currency : "ARS";
    const members = [];
    for (const m of asArray(src.members)) {
      const id = String(m?.id ?? "").slice(0, 40);
      const name = String(m?.name ?? "")
        .trim()
        .slice(0, 30);
      if (!id || !name || members.some(o => o.id === id) || members.length >= 20) continue;
      // Datos para pagarle (alias de Mercado Pago, usuario de Venmo, Zelle): solo se muestran para copiar
      const pay = {};
      for (const k of ["mp", "venmo", "zelle"]) {
        const v = String(m.pay?.[k] ?? "")
          .trim()
          .slice(0, 60);
        if (v) pay[k] = v;
      }
      members.push({ id, name, ...(Object.keys(pay).length ? { pay } : {}) });
    }
    if (members.length < 2) return null;
    const ids = new Set(members.map(m => m.id));
    const money = v => Math.round(Math.max(0, toNumber(v)) * 100) / 100;
    const items = asArray(src.items)
      .map(it => {
        const amount = money(it?.amount);
        if (!amount || !String(it?.description ?? "").trim()) return null;
        const cur = CURRENCIES.includes(it.currency) ? it.currency : currency;
        const payers = asArray(it.payers)
          .filter(p => ids.has(p?.m) && money(p.amount) > 0)
          .map(p => ({ m: p.m, amount: money(p.amount) }));
        const among = [...new Set(asArray(it.split?.among).filter(m => ids.has(m)))];
        const mode = ["equal", "exact", "percent", "shares"].includes(it.split?.mode) ? it.split.mode : "equal";
        const values = {};
        if (mode !== "equal")
          for (const [m, v] of Object.entries(it.split?.values ?? {}))
            if (ids.has(m) && toNumber(v) > 0) values[m] = Math.round(toNumber(v) * 100) / 100;
        const pct = v => clamp(Math.round(toNumber(v) * 100) / 100, 0, 100);
        const rate = cur === currency ? 1 : Math.max(0, toNumber(it.rate));
        return {
          id: String(it.id || uid()),
          description: String(it.description).trim().slice(0, 60),
          date: Dates.isValid(it.date) ? it.date : date,
          amount,
          currency: cur,
          rate,
          rateSource: cur === currency ? "" : String(it.rateSource ?? "").slice(0, 60),
          rateDate: Dates.isValid(it.rateDate) ? it.rateDate : "",
          payers: payers.length ? payers : [{ m: members[0].id, amount }],
          split:
            mode === "equal" || !Object.keys(values).length
              ? { mode: "equal", among: among.length ? among : members.map(m => m.id) }
              : { mode, among: Object.keys(values), values },
          ...(pct(it.tip) ? { tip: pct(it.tip) } : {}),
          ...(pct(it.tax) ? { tax: pct(it.tax) } : {}),
          ...by(it),
        };
      })
      .filter(Boolean);
    const payments = asArray(src.payments)
      .map(p => {
        if (p?.kind === "convert") {
          const target = CURRENCIES.includes(p.target) ? p.target : null;
          const rates = Object.fromEntries(
            Object.entries(p.rates ?? {}).filter(([c, r]) => CURRENCIES.includes(c) && toNumber(r) > 0),
          );
          const moves = asArray(p.moves).filter(
            mv => ids.has(mv?.m) && CURRENCIES.includes(mv.currency) && rates[mv.currency],
          );
          if (!target || !moves.length) return null;
          return {
            id: String(p.id || uid()),
            kind: "convert",
            date: Dates.isValid(p.date) ? p.date : date,
            target,
            rates,
            moves: moves.map(mv => ({
              m: mv.m,
              currency: mv.currency,
              amount: Math.round(toNumber(mv.amount) * 100) / 100,
            })),
            ...by(p),
          };
        }
        const amount = money(p?.amount);
        if (!amount || !ids.has(p.from) || !ids.has(p.to) || p.from === p.to) return null;
        return {
          id: String(p.id || uid()),
          date: Dates.isValid(p.date) ? p.date : date,
          from: p.from,
          to: p.to,
          amount,
          currency: CURRENCIES.includes(p.currency) ? p.currency : currency,
          note: String(p.note ?? "").slice(0, 80),
          ...by(p),
        };
      })
      .filter(Boolean);
    return {
      id: String(src.id || uid()),
      name: String(src.name).trim().slice(0, 60),
      date,
      currency,
      dolar: FX_DOLAR_TYPES.includes(src.dolar) ? src.dolar : "bolsa",
      // Tu parte entra sola a tus gastos ("auto") o no ("off"). Los grupos de antes de esta opción
      // arrancan apagados, para no cambiar los totales de meses ya cerrados; los nuevos la prenden al crearse
      personal: ["auto", "off"].includes(src.personal) ? src.personal : "off",
      categoryId: String(src.categoryId ?? "comida").slice(0, 40),
      members,
      items,
      payments,
      ...(src.expenseId ? { expenseId: String(src.expenseId) } : {}),
      ...(src.demo ? { demo: true } : {}),
      ...sharedCloud(src.cloud, ids),
    };
  },

  category(c) {
    return {
      id: String(c?.id || uid()),
      name: String(c?.name || "Sin nombre").slice(0, 40),
      icon: String(c?.icon || "🏷️").slice(0, 8),
      color: isHexColor(c?.color) ? c.color : "#9c9c9d",
    };
  },

  subscription(s, ctx) {
    if (!s || !String(s.name ?? "").trim()) return null;
    const nextDate = Dates.isValid(s.nextDate) ? s.nextDate : Dates.today();
    const amount = Math.max(0, toNumber(s.amount));
    const priceHistory = asArray(s.priceHistory)
      .filter(h => Dates.isValid(h?.date))
      .map(h => ({ date: h.date, amount: Math.max(0, toNumber(h.amount)) }));
    return {
      id: String(s.id || uid()),
      name: String(s.name).trim().slice(0, 80),
      amount,
      currency: CURRENCIES.includes(s.currency) ? s.currency : "ARS",
      frequency: FREQUENCIES[s.frequency] ? s.frequency : "mensual",
      nextDate,
      anchorDay: clamp(Number(s.anchorDay) || Dates.dayOf(nextDate), 1, 31),
      categoryId: ctx.ids.has(s.categoryId) ? s.categoryId : ctx.fallback,
      paymentMethod: String(s.paymentMethod ?? "").slice(0, 40),
      notes: String(s.notes ?? "").slice(0, 300),
      status: STATUSES[s.status] ? s.status : "activa",
      usage: Object.hasOwn(USAGE, s.usage ?? "") ? (s.usage ?? "") : "",
      priceHistory: priceHistory.length ? priceHistory : [{ date: Dates.today(), amount }],
      ...(s.calendarKey ? { calendarKey: String(s.calendarKey).slice(0, 80) } : {}),
      ...(s.cardTax ? { cardTax: true } : {}),
      ...(s.demo ? { demo: true } : {}),
    };
  },

  expense(e, ctx) {
    if (!e || !String(e.description ?? "").trim() || !Dates.isValid(e.date)) return null;
    return {
      id: String(e.id || uid()),
      description: String(e.description).trim().slice(0, 80),
      amount: Math.max(0, toNumber(e.amount)),
      currency: CURRENCIES.includes(e.currency) ? e.currency : "ARS",
      date: e.date,
      categoryId: ctx.ids.has(e.categoryId) ? e.categoryId : ctx.fallback,
      paymentMethod: String(e.paymentMethod ?? "").slice(0, 40),
      recurring: Boolean(e.recurring) && !e.templateId && !e.subscriptionId && !e.installmentId,
      ...(e.calendarKey && e.recurring ? { calendarKey: String(e.calendarKey).slice(0, 80) } : {}),
      ...(e.templateId ? { templateId: String(e.templateId) } : {}),
      ...(e.subscriptionId ? { subscriptionId: String(e.subscriptionId) } : {}),
      ...(e.installmentId
        ? {
            installmentId: String(e.installmentId),
            installmentN: clamp(Math.round(Number(e.installmentN) || 1), 1, 120),
            installmentCount: clamp(Math.round(Number(e.installmentCount) || 1), 1, 120),
          }
        : {}),
      ...(e.cardTax ? { cardTax: true } : {}),
      // Gasto personal que viene de un gasto compartido (lo maneja core/shared-personal.js)
      ...(typeof e.shared?.group === "string" && typeof e.shared?.item === "string"
        ? { shared: { group: e.shared.group, item: e.shared.item } }
        : {}),
      ...(e.demo ? { demo: true } : {}),
    };
  },

  income(i) {
    if (!i || !String(i.description ?? "").trim() || !Dates.isValid(i.date)) return null;
    return {
      id: String(i.id || uid()),
      description: String(i.description).trim().slice(0, 80),
      amount: Math.max(0, toNumber(i.amount)),
      currency: CURRENCIES.includes(i.currency) ? i.currency : "ARS",
      date: i.date,
      sourceId: INCOME_SOURCES.some(x => x.id === i.sourceId) ? i.sourceId : "otros",
      recurring: Boolean(i.recurring) && !i.templateId,
      ...(i.recurring && !i.templateId && Array.isArray(i.raises) && i.raises.length
        ? {
            raises: i.raises
              .filter(r => Dates.isValid(r?.from) && toNumber(r?.amount) > 0)
              .map(r => ({ from: r.from, amount: toNumber(r.amount) }))
              .sort((a, b) => a.from.localeCompare(b.from))
              .slice(-24),
          }
        : {}),
      ...(i.templateId ? { templateId: String(i.templateId) } : {}),
      ...(i.demo ? { demo: true } : {}),
    };
  },

  /** Meta de ahorro. `target` va en `currency` (las metas viejas no la tienen: eran en tu moneda);
      `saved` es lo ahorrado en tu moneda y `savedUsd` lo ahorrado en dólares. */
  goal(g, base = "ARS") {
    if (!g || !String(g.name ?? "").trim() || toNumber(g.target) <= 0) return null;
    const savedUsd = Math.max(0, toNumber(g.savedUsd));
    return {
      id: String(g.id || uid()),
      name: String(g.name).trim().slice(0, 60),
      target: toNumber(g.target),
      currency: CURRENCIES.includes(g.currency) ? g.currency : base,
      saved: Math.max(0, toNumber(g.saved)),
      ...(savedUsd > 0 ? { savedUsd } : {}),
      deadline: Dates.isValid(g.deadline) ? g.deadline : "",
      ...(g.demo ? { demo: true } : {}),
    };
  },

  /** Traduce los datos de la versión anterior de la app (nombres de campos cortos). */
  fromV1(old) {
    const s = old.settings ?? {};
    return {
      meta: { updatedAt: 0 },
      settings: { baseCurrency: s.base, monthlyBudget: s.budget, remindDays: s.remind, rates: s.rates },
      categories: old.cats,
      categoryBudgets: old.catBudgets,
      subscriptions: asArray(old.subs).map(x => {
        const anchorDay = Dates.isValid(x.next) ? Dates.dayOf(x.next) : 1;
        const nextDate = Dates.isValid(x.next) ? nextOnOrAfter(x.next, x.freq, anchorDay) : Dates.today();
        return {
          id: x.id,
          name: x.name,
          amount: x.amount,
          currency: x.cur,
          frequency: x.freq,
          nextDate,
          anchorDay,
          categoryId: x.cat,
          paymentMethod: x.pay,
          notes: x.notes,
          status: x.status,
          usage: x.usage,
          demo: x.demo,
          priceHistory: x.prevAmount
            ? [
                { date: Dates.today(), amount: x.prevAmount },
                { date: Dates.today(), amount: x.amount },
              ]
            : [],
        };
      }),
      expenses: asArray(old.exps).map(x => ({
        id: x.id,
        description: x.desc,
        amount: x.amount,
        currency: x.cur,
        date: x.date,
        categoryId: x.cat,
        paymentMethod: x.pay,
        recurring: x.rec,
        templateId: x.parent,
        demo: x.demo,
      })),
      goals: asArray(old.goals).map(g => ({ ...g, deadline: g.date })),
    };
  },
};

/**
 * Formato viejo → nuevo. Personas (por posición) → miembros "m1", "m2"… (el primero sos vos);
 * cada gasto toma la moneda y la fecha del grupo, con cotización 1; "saldado" → los pagos que
 * faltaban para quedar a mano, con la nota "Saldado antes de la actualización".
 */
export function migrateSharedEvent(x) {
  const people = asArray(x.people)
    .map(p =>
      String(p ?? "")
        .trim()
        .slice(0, 30),
    )
    .filter(Boolean)
    .slice(0, 20);
  if (people.length < 2) return null;
  const id = i => `m${i + 1}`;
  const n = people.length;
  const date = Dates.isValid(x.date) ? x.date : Dates.today();
  const currency = CURRENCIES.includes(x.currency) ? x.currency : "ARS";
  const items = asArray(x.items)
    .map(it => {
      const amount = Math.max(0, toNumber(it?.amount));
      if (!amount || !String(it?.description ?? "").trim()) return null;
      const among = [
        ...new Set(
          asArray(it.among)
            .map(Number)
            .filter(i => Number.isInteger(i) && i >= 0 && i < n),
        ),
      ].sort((a, b) => a - b);
      const paidBy = clamp(Math.round(Number(it.paidBy) || 0), 0, n - 1);
      return {
        id: String(it.id || uid()),
        description: it.description,
        date,
        amount,
        currency,
        rate: 1,
        rateSource: "",
        rateDate: "",
        payers: [{ m: id(paidBy), amount }],
        split: { mode: "equal", among: (among.length ? among : people.map((_, i) => i)).map(id) },
      };
    })
    .filter(Boolean);
  const ev = { ...x, members: people.map((name, i) => ({ id: id(i), name })), date, currency, items, payments: [] };
  delete ev.people;
  delete ev.settled;
  if (x.settled)
    ev.payments = transfers(ev).map(t => ({
      id: uid(),
      date,
      from: t.from,
      to: t.to,
      amount: t.amount,
      currency: t.currency,
      note: "Saldado antes de la actualización",
    }));
  return ev;
}

/** Quién cargó un gasto o pago de un grupo compartido entre cuentas (id de la cuenta). */
function by(x) {
  return typeof x?.by === "string" && /^[\w-]{1,60}$/.test(x.by) ? { by: x.by } : {};
}

/**
 * Datos de un grupo compartido entre cuentas: tu rol ("owner" o "guest"), qué miembro sos
 * vos y qué cuentas están unidas a qué miembro. Los datos del grupo viven en la base
 * (ver sync/shared-cloud.js); esto es lo que necesita la pantalla.
 */
function sharedCloud(cloud, ids) {
  if (!cloud || !["owner", "guest"].includes(cloud.role) || !ids.has(cloud.me)) return {};
  const accounts = asArray(cloud.accounts)
    .filter(a => ids.has(a?.member) && ["owner", "guest"].includes(a.role))
    .map(a => ({
      member: a.member,
      role: a.role,
      user: String(a.user ?? "").slice(0, 60),
      joined: String(a.joined ?? "").slice(0, 40),
    }));
  return { cloud: { role: cloud.role, me: cloud.me, accounts } };
}
