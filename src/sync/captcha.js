/* =========================================================================
   Verificación anti-bots (Cloudflare Turnstile) para crear cuenta, entrar y
   pedir el mail de "olvidé mi contraseña". Supabase la exige cuando está
   activada en Authentication → Attack Protection; el token va en
   gotrue_meta_security.captcha_token y sirve una sola vez.
   Sin "turnstileSiteKey" en config.js no se muestra nada.
   ========================================================================= */
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const WAIT_MS = 30000;

const fail = () => Object.assign(new Error("Sin verificación"), { code: "rejected", reason: "captcha_failed" });

export const Captcha = {
  loading: null,

  get siteKey() {
    const key = window.NUMO_CONFIG?.turnstileSiteKey;
    return typeof key === "string" && /^[0-9A-Za-z_-]{10,100}$/.test(key) ? key : "";
  },
  get enabled() {
    return Boolean(this.siteKey);
  },

  /** Carga el script de Cloudflare una sola vez. */
  load() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    this.loading ??= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT;
      script.async = true;
      script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(fail()));
      script.onerror = () => {
        this.loading = null;
        script.remove();
        reject(fail());
      };
      document.head.append(script);
    });
    return this.loading;
  },

  /**
   * Pone la verificación en `el` y devuelve con qué pedir el token (espera si todavía no está)
   * y con qué reiniciarla después de usarlo. Sin site key, el token es "" y no se muestra nada.
   */
  mount(el, action) {
    if (!this.enabled || !el) return { active: false, token: async () => "", reset() {} };
    el.hidden = false;
    const state = { token: "", id: null, waiters: [] };
    const settle = token => {
      state.token = token;
      for (const waiter of state.waiters.splice(0)) waiter(token);
    };
    this.load()
      .then(turnstile => {
        if (!el.isConnected) return;
        state.id = turnstile.render(el, {
          sitekey: this.siteKey,
          action,
          language: "es",
          size: "flexible",
          theme: document.documentElement.dataset.numoTheme === "light" ? "light" : "dark",
          callback: settle,
          "expired-callback": () => {
            state.token = "";
          },
          "error-callback": () => {
            state.token = "";
          },
        });
      })
      .catch(() => {
        el.textContent = "No se pudo cargar la verificación anti-robots. Revisá internet y volvé a abrir esta ventana.";
        el.classList.add("captcha--error");
      });
    return {
      active: true,
      token: () =>
        state.token
          ? Promise.resolve(state.token)
          : new Promise((resolve, reject) => {
              const timer = setTimeout(() => {
                state.waiters = state.waiters.filter(w => w !== done);
                reject(fail());
              }, WAIT_MS);
              const done = token => {
                clearTimeout(timer);
                resolve(token);
              };
              state.waiters.push(done);
            }),
      /** Cada token sirve una vez: después de usarlo se pide otro. */
      reset: () => {
        state.token = "";
        if (state.id !== null) window.turnstile?.reset(state.id);
      },
    };
  },
};
