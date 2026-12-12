import { PAYMENT_METHODS } from "../config.js";

/* =========================================================================
   MÉTODOS DE PAGO
   Los que trae Numo (fijos) más los propios, guardados en settings.paymentMethods:
   así viajan con la cuenta y la copia de seguridad, y se pueden quitar de la lista
   sin tocar los gastos que ya los usan.
   ========================================================================= */
const key = m => m.toLocaleLowerCase("es");
const clean = m =>
  String(m ?? "")
    .trim()
    .slice(0, 40);

/** Los de Numo con los que se cobra la percepción en moneda extranjera (crédito y débito). */
const CARDS = new Set(["tarjeta de crédito", "tarjeta de débito", "crédito", "débito"]);

export const PaymentMethods = {
  MAX: 50,
  isBuiltIn: m => PAYMENT_METHODS.some(p => key(p) === key(clean(m))),
  /** ¿Es una de las tarjetas de la lista? Solo esas marcan solo el tilde de tarjeta; un método propio no. */
  isCard: m => CARDS.has(key(clean(m))),
  /** Todos, en orden: los de Numo y después los propios. */
  list(state) {
    return [...PAYMENT_METHODS, ...(state?.settings?.paymentMethods ?? [])];
  },
  /** Suma un método propio a la lista si no estaba. Se llama al guardar, importar o recibir datos. */
  remember(state, method) {
    const m = clean(method);
    const own = state.settings.paymentMethods;
    if (!m || this.isBuiltIn(m) || own.some(x => key(x) === key(m)) || own.length >= this.MAX) return false;
    own.push(m);
    return true;
  },
  /** Lo quita de la lista. Los gastos, suscripciones y cuotas que lo usan quedan igual. */
  forget(state, method) {
    state.settings.paymentMethods = state.settings.paymentMethods.filter(x => key(x) !== key(clean(method)));
  },
  /** Ordena y limpia una lista guardada: sin vacíos, repetidos ni los de Numo. */
  normalize(list) {
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
      const m = clean(raw);
      if (m && !this.isBuiltIn(m) && !out.some(x => key(x) === key(m)) && out.length < this.MAX) out.push(m);
    }
    return out;
  },
  /** Datos de antes de que existiera la lista: se arma con los métodos que ya aparecen en ellos. */
  fromData(src) {
    const used = ["subscriptions", "expenses", "installments"].flatMap(k =>
      (Array.isArray(src?.[k]) ? src[k] : []).map(x => x?.paymentMethod),
    );
    return this.normalize(used);
  },
};
