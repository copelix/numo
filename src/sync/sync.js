import { CONFIG } from "../config.js";
import { Demo } from "../core/demo.js";
import { Finance } from "../core/finance.js";
import { SharedPersonal } from "../core/shared-personal.js";
import { createInitialState, Schema } from "../core/schema.js";
import { Store } from "../core/store.js";
import { Storage } from "../lib/storage.js";
import { $$, asArray } from "../lib/utils.js";
import { Cloud } from "./cloud.js";
import { SharedCloud } from "./shared-cloud.js";

/* =========================================================================
   8. GUARDADO EN TU CUENTA DE CLAUDE (capacidad "db" de la página)
   Cada persona escribe en data/users/<su id>/, que es privado: nadie más
   lo lee, ni siquiera el dueño de la página.
   Documentos: "core" (ajustes, suscripciones, metas…) y uno por mes de
   gastos ("exp-AAAA-MM") y de ingresos ("inc-AAAA-MM"), así ninguno se
   acerca al límite de tamaño.
   "core" se escribe último: su updatedAt marca que el guardado terminó.
   ========================================================================= */
export const Sync = {
  /**
   * Lo que la sincronización le pide a la interfaz: redibujar, avisar, preguntar con qué datos seguir,
   * abrir "Entrar" y seguir lo pendiente al entrar (por ejemplo, un link para sumarse a un grupo).
   * Lo conecta main.js; sin interfaz (por ejemplo, en las pruebas) no hace nada.
   */
  ui: {
    render() {},
    notify() {},
    choose: async () => null,
    login() {},
    afterSignIn() {},
  },
  mode: "connecting", // connecting | cloud | local
  status: "idle", // idle | pending | syncing | synced | error
  message: "",
  db: null,
  uid: null,
  provider: null, // "claude" | "numo"
  downloads: null,
  loaded: false, // no se sube nada hasta haber leído la cuenta
  everWrote: false, // si la primera escritura se rechaza, esta persona no puede guardar en la nube
  written: new Map(), // id del documento -> JSON guardado
  timer: null,
  running: false,
  again: false,
  unsubscribe: null,

  /** Pide las capacidades a Claude. Devuelve true si hay guardado en la cuenta. */
  async connect() {
    if (Cloud.enabled) {
      Cloud.restore();
      if (!Cloud.signedIn) return false;
      this.attachNumo();
      return true;
    }
    if (typeof window.claude?.use !== "function") return false;
    try {
      const [db, user, downloads] = await Promise.all([claude.use("db"), claude.use("user"), claude.use("downloads")]);
      this.downloads = downloads;
      const uid = user ? await user.id() : null;
      if (!db || !uid) return false;
      this.db = db;
      this.uid = uid;
      this.provider = "claude";
      return true;
    } catch (error) {
      console.warn("No se pudo conectar con la cuenta", error);
      return false;
    }
  },

  ref(id) {
    return this.db.doc(`data/users/${this.uid}/${id}`);
  },

  attachNumo() {
    this.db = Cloud.db();
    this.uid = `numo:${Cloud.session.user.id}`;
    this.provider = "numo";
  },

  /** Recién entró a su cuenta de Numo: decide qué datos quedan y empieza a sincronizar. */
  async signedIn() {
    this.attachNumo();
    this.mode = "connecting";
    this.loaded = false;
    this.ui.render();
    let remote = null;
    try {
      remote = await this.load();
    } catch {
      /* start() vuelve a intentar y muestra el error */
    }
    let cache = { uid: null, state: Store.state };
    if (remote && Store.hasUserData()) {
      const choice = await this.ui.choose({
        title: "¿Con qué datos seguís?",
        message:
          "Tu cuenta ya tiene datos guardados, y en este dispositivo también hay. Elegí cuáles conservar: los otros se reemplazan.",
        options: [
          { value: "device", label: "Los de este dispositivo" },
          { value: "cloud", label: "Los de mi cuenta", variant: "primary" },
        ],
      });
      if (choice === "device") {
        Store.state.meta.updatedAt = Date.now();
        cache = { uid: this.uid, state: Store.state };
      }
    }
    await this.start(cache);
    this.ui.notify(
      Cloud.isAnonymous
        ? "Listo: entraste sin cuenta. Guardá un mail en Más → Tu cuenta para no perder el acceso."
        : `Listo: tus datos se guardan en tu cuenta (${Cloud.email}).`,
    );
    // Si llegó con un link para sumarse a un grupo, sigue con eso
    this.ui.afterSignIn();
  },

  /** Cierra la sesión: los datos quedan en la cuenta y se borran de este dispositivo.
      Con { push: false } no sube lo pendiente (por ejemplo, después de borrar la cuenta). */
  async signOut({ push = true } = {}) {
    if (push && this.status === "pending") await this.push();
    this.paused = false;
    this.unsubscribe?.();
    this.unsubscribe = null;
    clearTimeout(this.timer);
    SharedCloud.reset();
    await Cloud.signOut();
    this.db = null;
    this.uid = null;
    this.provider = null;
    this.loaded = false;
    this.written.clear();
    Store.state = this.freshState();
    Storage.remove(CONFIG.cacheKey);
    this.startLocal(null);
  },

  /** Parte el estado en documentos: "core" + uno por mes de gastos. */
  split(state) {
    const months = new Map();
    for (const e of state.expenses) {
      const key = e.date.slice(0, 7);
      if (!months.has(key)) months.set(key, []);
      months.get(key).push(e);
    }
    const incomeMonths = new Map();
    for (const i of state.incomes) {
      const key = i.date.slice(0, 7);
      if (!incomeMonths.has(key)) incomeMonths.set(key, []);
      incomeMonths.get(key).push(i);
    }
    const { expenses, incomes, ...core } = state;
    // De los grupos compartidos entre cuentas, en tu "core" va solo lo tuyo (el resto vive en la base)
    core.shared = state.shared.map(g => (g.cloud ? SharedCloud.stub(g) : g));
    const docs = new Map();
    for (const [key, items] of months) docs.set(`exp-${key}`, { items });
    for (const [key, items] of incomeMonths) docs.set(`inc-${key}`, { items });
    docs.set("core", { ...core, months: [...months.keys()].sort(), incomeMonths: [...incomeMonths.keys()].sort() });
    return docs;
  },

  /** Recuerda lo que hay en la cuenta para escribir solo lo que cambió. */
  markClean(state) {
    this.written.clear();
    for (const [id, body] of this.split(state)) this.written.set(id, JSON.stringify(body));
  },

  async load() {
    const core = await this.ref("core").get();
    if (!core.exists) return null;
    const { months, incomeMonths, ...rest } = core.data();
    const readMonths = async (prefix, list) => {
      const keys = asArray(list).filter(k => /^\d{4}-\d{2}$/.test(k));
      const snaps = await Promise.all(keys.map(k => this.ref(`${prefix}-${k}`).get()));
      return snaps.flatMap(snap => (snap.exists ? asArray(snap.data().items) : []));
    };
    const [expenses, incomes] = await Promise.all([readMonths("exp", months), readMonths("inc", incomeMonths)]);
    // Los grupos compartidos entre cuentas se leen de sus tablas (solo con cuenta de Numo)
    const stubs = asArray(rest.shared).filter(g => g?.shared);
    const own = asArray(rest.shared).filter(g => !g?.shared);
    const shared = this.provider === "numo" ? [...own, ...(await SharedCloud.loadAll(stubs))] : own;
    return { ...rest, shared, expenses, incomes };
  },

  /** Primera conexión: decide qué datos quedan y empieza a escuchar cambios de otros dispositivos. */
  async start(cache) {
    this.mode = "cloud";
    this.setStatus("syncing");
    let remote;
    try {
      remote = await this.load();
    } catch (error) {
      if (error?.code === "auth" && this.provider === "numo") {
        if (!Store.state) Store.state = this.freshState();
        this.sessionLost();
        return;
      }
      this.setStatus("error", this.describe(error));
      if (!Store.state) Store.state = this.freshState();
      this.ui.render();
      setTimeout(() => this.retryStart(cache), 8000);
      return;
    }
    // Sesiones de antes de que la cuenta guardara tu nombre: se consulta una vez, sin apuro
    if (this.provider === "numo" && !Cloud.isAnonymous && Cloud.name === undefined)
      Cloud.loadName().then(
        () => this.ui.render(),
        () => {},
      );

    const local = Store.state;
    const localIsMine = cache?.uid === this.uid;
    const localHasOwnData = local && !cache?.uid && Store.hasUserData();
    let needsPush = false;

    if (remote) {
      const remoteState = Schema.normalize(remote);
      if (local && localIsMine && local.meta.updatedAt > remoteState.meta.updatedAt) {
        this.markClean(remoteState); // cambios hechos sin conexión: ganan los de este dispositivo
        needsPush = true;
      } else {
        Store.state = remoteState;
        this.markClean(remoteState);
      }
    } else {
      if (!(local && (localIsMine || localHasOwnData))) Store.state = this.freshState();
      needsPush = true;
    }

    this.loaded = true;
    // Una sola vez: los grupos a los que te sumaste antes quedan sumando tu parte a tus gastos
    const adopted = this.provider === "numo" ? this.adoptJoined(Store.state.shared) : null;
    if (Finance.settle() || needsPush || adopted) Store.save({ render: false });
    else {
      Store.persist();
      this.setStatus("synced");
    }
    this.ui.render();
    this.watch();
  },

  retryStart(cache) {
    if (this.loaded) return;
    if (navigator.onLine === false) {
      setTimeout(() => this.retryStart(cache), 8000);
      return;
    }
    this.start(cache);
  },

  freshState() {
    const state = createInitialState();
    Demo.add(state);
    return state;
  },

  /** Sin cuenta (abierta fuera de Claude): todo queda en este navegador. */
  startLocal(cache) {
    this.mode = "local";
    if (!Store.state) Store.state = cache ? Schema.normalize(cache.state) : this.freshState();
    if (!Finance.settle()) Store.persist();
    else Store.save({ render: false });
    this.setStatus("idle");
    this.ui.render();
    if (!Storage.available)
      this.ui.notify("Estás en una vista previa: podés probar todo, pero los datos no se guardan al cerrar.", {
        duration: 7000,
      });
  },

  /** Deja de subir cambios y espera a que termine lo que se estaba subiendo (antes de borrar la cuenta). */
  async pause() {
    this.paused = true;
    clearTimeout(this.timer);
    while (this.running) await new Promise(resolve => setTimeout(resolve, 50));
  },
  resume() {
    this.paused = false;
    if (this.status === "pending") this.schedulePush();
  },

  schedulePush() {
    if (this.mode !== "cloud" || !this.loaded || this.paused) return;
    clearTimeout(this.timer);
    this.setStatus("pending");
    this.timer = setTimeout(() => this.push(), 800);
  },

  /** Sube solo los documentos que cambiaron, de a uno; "core" al final. */
  async push() {
    clearTimeout(this.timer);
    if (this.mode !== "cloud" || !this.loaded || this.paused) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    this.setStatus("syncing");
    try {
      do {
        this.again = false;
        const docs = this.split(Store.state);
        for (const id of this.written.keys()) if (!docs.has(id)) docs.set(id, null); // meses que quedaron vacíos
        const order = [...docs.keys()].filter(id => id !== "core").concat("core");
        for (const id of order) {
          const body = docs.get(id);
          if (body === null) {
            await this.ref(id).delete();
            this.written.delete(id);
            continue;
          }
          const json = JSON.stringify(body);
          if (this.written.get(id) === json) continue;
          await this.ref(id).set(body);
          this.everWrote = true;
          this.written.set(id, json);
        }
        if (this.provider === "numo") await SharedCloud.push(Store.state);
      } while (this.again);
      this.setStatus("synced");
      if (this.pullAfterPush) {
        this.pullAfterPush = false;
        setTimeout(() => this.pullShared(), 0);
      }
    } catch (error) {
      // Quien abre una página compartida sin permiso de escritura recibe "invalid_argument"
      // en su primera escritura: sigue funcionando, guardando en su navegador.
      if (error?.code === "invalid_argument" && !this.everWrote) {
        this.fallbackToLocal();
        return;
      }
      if (error?.code === "auth" && this.provider === "numo") {
        this.sessionLost();
        return;
      }
      this.setStatus("error", this.describe(error));
      if (error?.code === "unavailable") setTimeout(() => this.push(), 4000 + Math.random() * 2000);
    } finally {
      this.running = false;
    }
  },

  /** La sesión venció o se cerró en otro lado: sigue andando en este navegador y pide entrar de nuevo. */
  sessionLost() {
    Cloud.keep(null);
    this.provider = null;
    this.fallbackToLocal();
    this.ui.notify("Tu sesión se cerró. Entrá de nuevo para seguir guardando en tu cuenta.", {
      actionLabel: "Entrar",
      onAction: () => this.ui.login(),
      duration: 9000,
    });
  },

  fallbackToLocal() {
    this.mode = "local";
    this.loaded = false;
    clearTimeout(this.timer);
    this.unsubscribe?.();
    this.unsubscribe = null;
    Store.persist();
    this.setStatus("idle");
    this.ui.render();
  },

  /** Escucha "core": si otro dispositivo guardó algo más nuevo, lo trae. */
  watch() {
    this.unsubscribe?.();
    const stopShared = this.provider === "numo" ? this.watchShared() : () => {};
    const stopCore = this.ref("core").onSnapshot(
      snap => {
        if (!snap.exists || snap.metadata.hasPendingWrites || this.running) return;
        const at = Number(snap.data()?.meta?.updatedAt) || 0;
        if (at > Store.state.meta.updatedAt) this.pullRemote();
      },
      error => {
        if (error.code === "auth" && this.provider === "numo") {
          this.sessionLost();
          return;
        }
        if (error.code === "unavailable" && this.provider !== "numo") setTimeout(() => this.watch(), 5000);
      },
    );
    this.unsubscribe = () => {
      stopCore?.();
      stopShared();
    };
  },

  /**
   * Los grupos compartidos los cambian otras personas: se miran cada 20 s con la app a la vista
   * y al volver a ella. Si hay algo tuyo sin subir, se espera a la próxima vuelta.
   */
  watchShared() {
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      await this.pullShared();
    };
    const timer = setInterval(check, 20000);
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    addEventListener("focus", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      removeEventListener("focus", onVisible);
    };
  },

  /** Trae los grupos compartidos. Con { force: true } (al sumarse a uno) no espera a que se suba lo pendiente. */
  /** Prende tu parte en los grupos a los que te sumaste antes (ver SharedPersonal.adoptJoined) y avisa. */
  adoptJoined(groups) {
    const adopted = SharedPersonal.adoptJoined(Store.state, groups);
    if (adopted > 0)
      this.ui.notify(
        adopted === 1
          ? "Tu parte del grupo al que te sumaste ahora entra sola en tus gastos."
          : `Tu parte de los ${adopted} grupos a los que te sumaste ahora entra sola en tus gastos.`,
      );
    return adopted;
  },

  async pullShared({ force = false } = {}) {
    if (this.provider !== "numo") return;
    if (!force && (this.running || this.status === "pending" || SharedCloud.pending(Store.state))) {
      this.pullAfterPush = true; // se lee apenas termine de subir lo pendiente
      return;
    }
    try {
      const stubs = Store.state.shared.filter(g => g.cloud).map(g => SharedCloud.stub(g));
      const groups = (await SharedCloud.loadAll(stubs)).map(g => Schema.sharedEvent(g)).filter(Boolean);
      if (!force && (this.running || this.status === "pending")) return;
      // Una sola vez: los grupos a los que te sumaste antes quedan sumando tu parte a tus gastos
      const adopted = this.adoptJoined(groups);
      const before = JSON.stringify(Store.state.shared.filter(g => g.cloud));
      // Si no había nada que prender, la marca se guarda con el próximo cambio: guardar ahora solo por
      // ella podría pisar lo que se cargó en otro dispositivo
      if (!adopted && JSON.stringify(groups) === before) return;
      Store.state.shared = [...Store.state.shared.filter(g => !g.cloud), ...groups];
      // Tu parte de lo que cargaron otros entra a tus gastos: eso sí se guarda en tu cuenta
      if (Finance.settle() || adopted) Store.save();
      else {
        Store.persist();
        this.ui.render();
      }
    } catch (error) {
      if (error?.code === "auth") this.sessionLost();
    }
  },

  async pullRemote() {
    try {
      const remote = await this.load();
      if (!remote || (Number(remote.meta?.updatedAt) || 0) <= Store.state.meta.updatedAt || this.running) return;
      Store.state = Schema.normalize(remote);
      this.markClean(Store.state);
      Store.persist();
      this.ui.render();
      this.setStatus("synced");
    } catch {
      /* se reintenta con el próximo aviso de cambios */
    }
  },

  describe(error) {
    switch (error?.code) {
      case "quota_exceeded":
        return "se llenó el espacio de guardado. Exportá un respaldo y borrá gastos viejos.";
      case "unavailable":
        return "sin conexión por ahora, se reintenta solo.";
      case "revoked":
        return "se perdió el acceso a esta página. Volvé a abrirla.";
      case "auth":
        return "tu sesión venció. Entrá de nuevo.";
      default:
        return navigator.onLine === false ? "sin conexión a internet." : "error al guardar.";
    }
  },

  setStatus(status, message = "") {
    this.status = status;
    this.message = message;
    $$("[data-sync-status]").forEach(el => {
      el.textContent = this.statusLabel();
    });
  },

  statusLabel() {
    if (this.mode === "connecting") return "Conectando con tu cuenta…";
    if (this.mode === "local")
      return Storage.available ? "Guardado solo en este navegador" : "Vista previa: los datos no se guardan";
    const where =
      this.provider === "numo"
        ? Cloud.isAnonymous
          ? "Guardado en tu cuenta sin mail"
          : "Guardado en tu cuenta de Numo"
        : "Guardado en tu cuenta de Claude";
    switch (this.status) {
      case "pending":
        return "Cambios por guardar…";
      case "syncing":
        return "Guardando…";
      case "error":
        return `No se pudo guardar: ${this.message}`;
      default:
        return where;
    }
  },
};
