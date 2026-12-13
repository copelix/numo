/* =========================================================================
   GASTOS COMPARTIDOS: CUENTAS (lógica pura, sin estado ni interfaz)
   Un grupo tiene miembros con id ("m1", "m2"… el primero sos vos), gastos y
   pagos. Cada gasto queda en su moneda original; los saldos se calculan por
   moneda y nunca se recalculan con la cotización de hoy.

   Gasto:  { id, description, date, amount, currency, rate, rateSource, rateDate,
             payers: [{ m, amount }], split: { mode: "equal", among: [ids] } }
           rate = unidades de la moneda del grupo por 1 unidad de la moneda del gasto.
   Pago:   { id, date, from, to, amount, currency, note }  (from le pagó a to)
   Pase de moneda: { id, kind: "convert", date, target, rates: { USD: 1650 },
             moves: [{ m, currency, amount }] }  pasa saldos de una moneda a otra.
   ========================================================================= */

const cents = n => Math.round(n * 100);
/** Debajo de 50 centavos se considera "a mano" (redondeos). */
export const TOLERANCE = 0.5;

/** Formas de dividir un gasto. */
export const SPLIT_MODES = {
  equal: "Partes iguales",
  exact: "Montos",
  percent: "Porcentajes",
  shares: "Partes",
};

/** Propina más impuestos (tax), en %, que se suman al consumo. */
export const extrasPct = item => (Number(item.tip) || 0) + (Number(item.tax) || 0);
/** Lo que se pagó en total: el consumo más la propina y los impuestos. */
export const itemTotal = item => round2(item.amount * (1 + extrasPct(item) / 100));

/**
 * Cuánto le toca a cada miembro del consumo (sin propina ni impuestos), según la forma de dividir:
 * - equal: partes iguales entre los de `among`;
 * - exact: el monto de cada uno en `values` (tienen que sumar el consumo);
 * - percent: el % de cada uno en `values` (tienen que sumar 100);
 * - shares: partes de cada uno en `values` ("yo cuento 2").
 */
export function baseShares(item) {
  const { mode = "equal", among = [], values = {} } = item.split ?? {};
  const out = {};
  if (mode === "equal") {
    if (!among.length) return out;
    const part = item.amount / among.length;
    for (const m of among) out[m] = (out[m] ?? 0) + part;
    return out;
  }
  const entries = Object.entries(values).filter(([, v]) => Number(v) > 0);
  if (mode === "exact") for (const [m, v] of entries) out[m] = Number(v);
  if (mode === "percent") for (const [m, v] of entries) out[m] = (item.amount * Number(v)) / 100;
  if (mode === "shares") {
    const total = entries.reduce((t, [, v]) => t + Number(v), 0);
    for (const [m, v] of entries) out[m] = total ? (item.amount * Number(v)) / total : 0;
  }
  return out;
}

/** Cuánto le toca a cada uno en total: la propina y los impuestos se reparten en proporción a lo que consumió. */
export function shares(item) {
  const factor = 1 + extrasPct(item) / 100;
  return Object.fromEntries(Object.entries(baseShares(item)).map(([m, v]) => [m, v * factor]));
}

/**
 * ¿Cierra la división? Devuelve { ok, diff, unit }: cuánto falta (positivo) o sobra (negativo)
 * en la unidad de esa forma de dividir (moneda o %). Las partes iguales y las "partes" siempre cierran
 * mientras haya alguien.
 */
export function checkSplit(item) {
  const { mode = "equal", among = [], values = {} } = item.split ?? {};
  const sum = Object.values(values).reduce((t, v) => t + (Number(v) || 0), 0);
  if (mode === "exact")
    return { ok: Math.abs(item.amount - sum) < 0.01, diff: round2(item.amount - sum), unit: "money" };
  if (mode === "percent") return { ok: Math.abs(100 - sum) < 0.01, diff: round2(100 - sum), unit: "pct" };
  const people = mode === "equal" ? among.length : Object.values(values).filter(v => Number(v) > 0).length;
  return { ok: people > 0, diff: 0, unit: "people" };
}

/** ¿Lo que pusieron los que pagaron suma el total (consumo + propina + impuestos)? */
export function checkPayers(item) {
  const paid = item.payers.reduce((t, p) => t + p.amount, 0);
  const diff = round2(itemTotal(item) - paid);
  return { ok: Math.abs(diff) < 0.01, diff };
}

/** Las monedas en que hay gastos o pagos, empezando por la del grupo. */
export function currencies(ev) {
  const set = new Set([ev.currency]);
  for (const it of ev.items) set.add(it.currency);
  for (const p of ev.payments ?? []) {
    if (p.kind === "convert") {
      set.add(p.target);
      for (const mv of p.moves) set.add(mv.currency);
    } else set.add(p.currency);
  }
  return [...set];
}

/**
 * Por miembro y por moneda: lo que puso, lo que le toca y el saldo
 * (positivo: le deben). Los pagos y los pases de moneda ya están contados.
 */
export function balances(ev) {
  const rows = ev.members.map(m => ({ id: m.id, name: m.name, by: {} }));
  const index = new Map(rows.map((r, i) => [r.id, i]));
  const cell = (m, cur) => {
    const r = rows[index.get(m)];
    if (!r) return null;
    r.by[cur] ??= { paid: 0, share: 0, balance: 0 };
    return r.by[cur];
  };
  for (const it of ev.items) {
    for (const p of it.payers) {
      const c = cell(p.m, it.currency);
      if (c) c.paid += p.amount;
    }
    for (const [m, s] of Object.entries(shares(it))) {
      const c = cell(m, it.currency);
      if (c) c.share += s;
    }
  }
  for (const r of rows) for (const c of Object.values(r.by)) c.balance = c.paid - c.share;
  for (const p of ev.payments ?? []) {
    if (p.kind === "convert") {
      for (const mv of p.moves) {
        const from = cell(mv.m, mv.currency);
        const to = cell(mv.m, p.target);
        if (!from || !to) continue;
        from.balance -= mv.amount;
        to.balance += round2(mv.amount * (p.rates[mv.currency] ?? 1));
      }
      continue;
    }
    // Quien paga achica lo que debe; quien recibe, lo que le deben
    const from = cell(p.from, p.currency);
    const to = cell(p.to, p.currency);
    if (from) from.balance += p.amount;
    if (to) to.balance -= p.amount;
  }
  return rows;
}

/** El saldo de un miembro en una moneda (0 si no tiene). */
export const balanceOf = (row, currency) => row.by[currency]?.balance ?? 0;

/** La menor cantidad de transferencias para quedar a mano en una moneda (empareja al que más debe con al que más le deben). */
export function transfersIn(rows, currency) {
  const debtors = [];
  const creditors = [];
  for (const r of rows) {
    const c = cents(balanceOf(r, currency));
    if (c < -TOLERANCE * 100) debtors.push({ m: r.id, left: -c });
    else if (c > TOLERANCE * 100) creditors.push({ m: r.id, left: c });
  }
  debtors.sort((a, b) => b.left - a.left);
  creditors.sort((a, b) => b.left - a.left);
  const out = [];
  let d = 0;
  let k = 0;
  while (d < debtors.length && k < creditors.length) {
    const amount = Math.min(debtors[d].left, creditors[k].left);
    if (amount > TOLERANCE * 100) out.push({ from: debtors[d].m, to: creditors[k].m, amount: amount / 100, currency });
    debtors[d].left -= amount;
    creditors[k].left -= amount;
    if (debtors[d].left <= TOLERANCE * 100) d++;
    if (creditors[k].left <= TOLERANCE * 100) k++;
  }
  return out;
}

/** Quién le paga a quién, moneda por moneda. */
export function transfers(ev, rows = balances(ev)) {
  return currencies(ev).flatMap(cur => transfersIn(rows, cur));
}

/** Saldado = hay gastos y todos los saldos, en todas las monedas, dan cero. */
export function isSettled(ev, rows = balances(ev)) {
  return ev.items.length > 0 && rows.every(r => Object.values(r.by).every(c => Math.abs(c.balance) <= TOLERANCE));
}

/**
 * Pasa los saldos a una sola moneda con las cotizaciones elegidas (1 unidad de cada moneda = rates[moneda]
 * de la moneda destino). Devuelve los saldos convertidos, sin tocar nada guardado.
 */
export function convertedBalances(ev, target, rates, rows = balances(ev)) {
  return rows.map(r => {
    let total = 0;
    for (const [cur, c] of Object.entries(r.by)) total += cur === target ? c.balance : c.balance * (rates[cur] ?? 0);
    return { id: r.id, name: r.name, by: { [target]: { paid: 0, share: 0, balance: round2(total) } } };
  });
}

/** El registro que pasa todos los saldos a una moneda, para saldar en ella. */
export function conversionRecord(ev, target, rates, { id, date }, rows = balances(ev)) {
  const moves = [];
  for (const r of rows)
    for (const [cur, c] of Object.entries(r.by))
      if (cur !== target && Math.abs(c.balance) > 0.004)
        moves.push({ m: r.id, currency: cur, amount: round2(c.balance) });
  return { id, kind: "convert", date, target, rates: { ...rates }, moves };
}

export const round2 = n => Math.round(n * 100) / 100;

/* ---------- Formato viejo (antes de los miembros con id) ---------- */

/** Saldos con el cálculo de antes (personas por posición, una sola moneda). Se usa para verificar la migración. */
export function legacyBalances(ev) {
  const rows = ev.people.map(name => ({ name, paid: 0, share: 0, balance: 0 }));
  for (const it of ev.items) {
    rows[it.paidBy].paid += it.amount;
    const part = it.amount / it.among.length;
    for (const i of it.among) rows[i].share += part;
  }
  for (const r of rows) r.balance = r.paid - r.share;
  return rows;
}
